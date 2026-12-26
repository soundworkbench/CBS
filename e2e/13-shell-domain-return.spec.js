const { test, expect } = require('@playwright/test');

let serverHandle;
let spaAccounts;

const DELAYED_LEAK_MARKER = 'ADMIN_DELAYED_LEAK_MARKER_9912';
const TARGET_PROJECT_ID = 'PRJ-SYN-022';
const TARGET_PROJECT_NAME = '合成声学测试项目 22';
const TARGET_PROJECT_RENAMED = '合成声学测试项目 22（行内已改）';

function buildSyntheticProjects() {
  const projects = [];
  for (let i = 1; i <= 25; i++) {
    const seq = String(i).padStart(3, '0');
    const num = String(i).padStart(2, '0');
    projects.push({
      id: `PRJ-SYN-${seq}`,
      n: `合成声学测试项目 ${num}`,
      tpl: 'IPD',
      st: '开发',
      fin: 0,
      ln: '合成声学',
      lv: i === 22 ? '公司级' : '部门级',
      rt: 60 + (i % 30),
      up: '2026-06-01',
      tst: 0,
      hasWf: 1,
      ws: {
        total: 4,
        done: 2,
        doing: 1,
        delay: 0,
        suspect: 0,
        req_t: 2,
        req_f: 1,
      },
      rel: '2026-12-31',
      od: 0,
      source: 'native',
      category: '进行中',
      lockVersion: 1,
      localEditedFields: [],
    });
  }
  for (let i = 1; i <= 5; i++) {
    const seq = String(i).padStart(3, '0');
    const num = String(i).padStart(2, '0');
    projects.push({
      id: `PRJ-OTH-${seq}`,
      n: `常规外设测试项目 ${num}`,
      tpl: 'IPD',
      st: '计划',
      fin: 0,
      ln: '外设产线',
      lv: '部门级',
      rt: 40,
      up: '2026-06-01',
      tst: 0,
      hasWf: 1,
      ws: {
        total: 3,
        done: 1,
        doing: 1,
        delay: 0,
        suspect: 0,
        req_t: 1,
        req_f: 1,
      },
      rel: '2026-11-30',
      od: 0,
      source: 'native',
      category: '进行中',
      lockVersion: 1,
      localEditedFields: [],
    });
  }
  return projects;
}

function buildSyntheticWorkflows(projects) {
  const workflows = {};
  for (const project of projects) {
    workflows[project.id] = {
      stages: ['概念', '计划', '开发', '验证', '发布', '生命周期'],
      hidden_dummy: 0,
      nodes: [
        {
          k: `${project.id}-n1`,
          n: '概念评审 DCP1',
          pk: 'concept',
          st: '概念',
          bd: 'gate',
          s: 'finished',
          g: 1,
          t: 'TR1·DCP1',
          rl: 'LPDT',
          ow: ['Synthetic Owner'],
          es: '2026-01-01',
          ef: '2026-02-01',
          as: '2026-01-01',
          af: '2026-01-28',
          du: 28,
          dl: 0,
          sp: 0,
          rc: 1,
          rf: 1,
          dv: [],
          pr: [],
          nx: [`${project.id}-n2`],
        },
        {
          k: `${project.id}-n2`,
          n: '样机开发 TR4',
          pk: 'develop',
          st: '开发',
          bd: 'eng',
          s: 'doing',
          g: 1,
          t: 'TR4',
          rl: '研发经理',
          ow: ['Synthetic Owner'],
          es: '2026-03-01',
          ef: '2026-09-01',
          as: '2026-03-01',
          af: null,
          du: 120,
          dl: 0,
          sp: 0,
          rc: 1,
          rf: 0,
          dv: [],
          pr: [`${project.id}-n1`],
          nx: [],
        },
      ],
    };
  }
  return workflows;
}

function buildAdminCapabilitiesPayload(userId) {
  return {
    data: {
      userId,
      roles: ['root', 'rd_builder'],
      standardRoles: ['rd_builder'],
      primaryRole: 'rd_builder',
      primaryRoleLabel: '系统管理员',
      isAdmin: true,
      accessAdminEnabled: true,
      capabilities: {
        canDownloadVault: true,
        canManageVault: true,
        canViewConfidentialVault: true,
        canViewBom: true,
        canManageMcpKeys: true,
        canManageAccess: true,
        canViewBlueprint: true,
        canViewBusinessFinancials: true,
        canDeleteProject: false,
        canFreezeBaseline: true,
        canManageCapacity: true,
        canManageTrl: true,
        canMassReplaceEcn: true,
        canManageExGuard: true,
        canManageTargetCost: true,
        canManageDocTemplates: true,
        canWriteWorkbench: true,
      },
    },
  };
}

async function signInWithoutInitScript(page, account) {
  await page.goto(`${serverHandle.baseUrl}/signin`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(
    ({ token, role }) => {
      window.localStorage.setItem('NOCOBASE_TOKEN', token);
      window.localStorage.setItem('NOCOBASE_ROLE', role);
    },
    { token: account.token, role: account.role },
  );
}

test.describe('P0-R16 Batch 0: Shell domain navigation, PLM return & isolation', () => {
  test.beforeAll(async () => {
    const mod = await import('./harness/workbench-web-server.mjs');
    spaAccounts = mod.SYNTHETIC_SPA_ACCOUNTS;
    serverHandle = await mod.startWorkbenchWebServer({ port: 0 });
  });

  test.afterAll(async () => {
    if (serverHandle) {
      await serverHandle.close();
    }
  });

  test('1. dual-session isolation, search/inbox/list open PRJ-SYN-022, inline edit, and project detail return baseline', async ({ browser }) => {
    const adminContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const memberContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const adminPage = await adminContext.newPage();
    const memberPage = await memberContext.newPage();

    const pageErrors = [];
    const consoleErrors = [];
    for (const p of [adminPage, memberPage]) {
      p.on('pageerror', (err) => pageErrors.push(err.message));
      p.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
    }

    const projectsState = buildSyntheticProjects();
    const workflowsState = buildSyntheticWorkflows(projectsState);
    const pendingItems = [
      {
        id: 'pend-prj-syn-022',
        label: `${TARGET_PROJECT_ID} 阶段评审待办`,
        path: `/plm/ipd/projects/${TARGET_PROJECT_ID}`,
        count: 1,
      },
    ];
    let inlineUpdateCalls = 0;

    try {
      // Wire PLM & shell search/inbox fixtures on Admin session only
      await adminPage.route('**/api/workbenchShell:bootstrap*', async (route) => {
        const res = await route.fetch();
        const body = await res.json();
        if (body?.data && Array.isArray(body.data.domains)) {
          body.data.domains = body.data.domains.map((domain) =>
            domain.id === 'rd'
              ? {
                  ...domain,
                  menus: [
                    { key: 'projects', label: '项目清单', path: '/plm/ipd/projects' },
                    ...(domain.menus || []),
                  ],
                }
              : domain,
          );
          body.data.pending = { count: pendingItems.length, items: pendingItems };
        }
        await route.fulfill({
          status: res.status(),
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify(body),
        });
      });

      await adminPage.route('**/api/workbenchShell:pending*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ data: { count: pendingItems.length, items: pendingItems } }),
        });
      });

      await adminPage.route('**/api/workbenchShell:search*', async (route) => {
        const url = new URL(route.request().url());
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        const matches =
          !q || TARGET_PROJECT_ID.toLowerCase().includes(q) || TARGET_PROJECT_NAME.toLowerCase().includes(q)
            ? [
                {
                  id: `search-${TARGET_PROJECT_ID}`,
                  label: `${TARGET_PROJECT_NAME} (${TARGET_PROJECT_ID})`,
                  path: `/plm/ipd/projects/${TARGET_PROJECT_ID}`,
                  detail: 'PLM 项目',
                },
              ]
            : [];
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ data: matches }),
        });
      });

      await adminPage.route('**/api/plmWorkbench:snapshot*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            data: {
              today: '2026-06-01',
              fetchedAt: '2026-06-01T00:00:00Z',
              sourceStatus: 'live',
              roadmap: projectsState.map((p) => ({
                id: p.id,
                n: p.n,
                sn: p.id,
                ln: p.ln,
                lv: p.lv,
                st: p.st,
                rt: p.rt,
                doing: ['样机开发 TR4'],
                rel: p.rel,
                pvt: null,
                dvt: null,
                dlv: null,
                od: p.od,
                left: 180,
                hasWf: p.hasWf,
                owner: 'Synthetic Owner',
                lockVersion: p.lockVersion,
              })),
              projects: projectsState,
              workflows: workflowsState,
            },
          }),
        });
      });

      await adminPage.route('**/api/plmWorkbench:accessProfileMe*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify(buildAdminCapabilitiesPayload(spaAccounts.admin.user.id)),
        });
      });

      await adminPage.route('**/api/plmWorkbench:ipdProjectUpdate*', async (route) => {
        inlineUpdateCalls += 1;
        const payload = route.request().postDataJSON() || {};
        const target = projectsState.find((p) => p.id === payload.projectId);
        if (target) {
          if (typeof payload.name === 'string' && payload.name.trim()) {
            target.n = payload.name.trim();
          }
          if (typeof payload.productLine === 'string') {
            target.ln = payload.productLine;
          }
          target.lockVersion = (target.lockVersion || 1) + 1;
          target.localEditedFields = Array.from(new Set([...(target.localEditedFields || []), 'name']));
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            data: {
              project: {
                workItemId: target?.id || payload.projectId,
                name: target?.n || payload.name || TARGET_PROJECT_RENAMED,
                lineName: target?.ln || '合成声学',
                stage: target?.st || '开发',
                projectCategory: target?.category || '进行中',
                isKeyProject: (target?.lv || '公司级') === '公司级',
                lpdtRoleCode: target?.lpdtRoleCode || null,
                lockVersion: target?.lockVersion || 2,
                localEditedFields: target?.localEditedFields || ['name'],
              },
              auditLog: {
                id: `audit-${inlineUpdateCalls}`,
                action: 'update',
                createdAt: '2026-06-01T00:00:00Z',
              },
              changedFields: ['name'],
            },
          }),
        });
      });

      // Sign in both sessions independently (dual-session isolation)
      await signInWithoutInitScript(adminPage, spaAccounts.admin);
      await signInWithoutInitScript(memberPage, spaAccounts.member);

      await Promise.all([
        adminPage.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' }),
        memberPage.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' }),
      ]);

      await adminPage.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');
      await memberPage.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');

      // Dual-session isolation assertions
      expect(await adminPage.locator('.sw-nav-user-name').textContent()).toContain('Ada Admin');
      expect(await memberPage.locator('.sw-nav-user-name').textContent()).toContain('Ben Member');
      const memberBody = await memberPage.evaluate(() => document.body.innerText);
      expect(memberBody).not.toContain('Ada Admin');
      expect(memberBody).not.toContain(TARGET_PROJECT_ID);

      // 1a. Open PRJ-SYN-022 via global search
      await adminPage.locator('.sw-search-trigger').click();
      const searchInput = adminPage.locator('.sw-command-field input');
      await searchInput.waitFor({ state: 'visible' });
      await searchInput.fill(TARGET_PROJECT_ID);
      const searchResult = adminPage.locator('.sw-result', { hasText: TARGET_PROJECT_ID }).first();
      await searchResult.waitFor({ state: 'visible' });
      await searchResult.click();
      await adminPage.waitForSelector(`[data-project-detail-page="${TARGET_PROJECT_ID}"]`);
      expect(new URL(adminPage.url()).pathname).toBe(`/plm/ipd/projects/${TARGET_PROJECT_ID}`);

      // 1b. Open PRJ-SYN-022 via inbox (待办) from /hub
      await adminPage.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' });
      await adminPage.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');
      await adminPage.locator('.sw-inbox-trigger').click();
      const pendingLink = adminPage.locator(`a.sw-pending-card[href="/plm/ipd/projects/${TARGET_PROJECT_ID}"]`);
      await pendingLink.waitFor({ state: 'visible' });
      await pendingLink.click();
      await adminPage.waitForSelector(`[data-project-detail-page="${TARGET_PROJECT_ID}"]`);
      expect(new URL(adminPage.url()).pathname).toBe(`/plm/ipd/projects/${TARGET_PROJECT_ID}`);

      // 1c. Navigate to /plm/ipd/projects, filter by "合成声学", paginate to page 2
      await adminPage.goto(`${serverHandle.baseUrl}/plm/ipd/projects`, { waitUntil: 'networkidle' });
      const listSearch = adminPage.locator('input[placeholder="项目名称、编号或负责人"]');
      await listSearch.waitFor({ state: 'visible' });
      await listSearch.fill('合成声学');

      const footer = adminPage.locator('[data-ledger-footer="true"]');
      await expect(footer).toContainText('共 25 个项目');
      await footer.getByRole('button', { name: '下一页' }).click();

      const targetOpenBtn = adminPage.locator(`button[data-open-proj="${TARGET_PROJECT_ID}"]`);
      await targetOpenBtn.waitFor({ state: 'visible' });

      // 1d. Clicking row blank area does NOT navigate into project detail
      const targetRow = adminPage.locator(`.ag-row[row-id="${TARGET_PROJECT_ID}"]`).first();
      const blankCell = targetRow.locator('.ag-cell[col-id="date"], .ag-cell[col-id="planCompletionRate"]').first();
      await blankCell.click();
      expect(new URL(adminPage.url()).pathname).toBe('/plm/ipd/projects');
      expect(await adminPage.locator(`[data-project-detail-page="${TARGET_PROJECT_ID}"]`).count()).toBe(0);

      // 1e. Inline edit project name stays on list and persists update
      const inlinePencil = targetRow.locator('button.rd-inline-pencil').first();
      await inlinePencil.click({ force: true });
      const inlineInput = adminPage.locator('input[aria-label="项目名称"]');
      await inlineInput.waitFor({ state: 'visible' });
      expect(new URL(adminPage.url()).pathname).toBe('/plm/ipd/projects');
      await inlineInput.fill(TARGET_PROJECT_RENAMED);
      await inlineInput.press('Enter');
      await expect(adminPage.locator(`button[data-open-proj="${TARGET_PROJECT_ID}"]`)).toContainText(TARGET_PROJECT_RENAMED);
      expect(inlineUpdateCalls).toBeGreaterThanOrEqual(1);

      // 1f. Scroll main.sw-content, click project name to open detail, then return
      const scrollBefore = await adminPage.evaluate(() => {
        const main = document.querySelector('main.sw-content');
        if (!main) return 0;
        const maxScroll = Math.max(0, main.scrollHeight - main.clientHeight);
        if (maxScroll > 0) {
          main.scrollTop = Math.min(180, maxScroll);
        }
        return main.scrollTop;
      });
      expect(scrollBefore).toBeGreaterThan(0);

      await adminPage.locator(`button[data-open-proj="${TARGET_PROJECT_ID}"]`).click();
      await adminPage.waitForSelector(`[data-project-detail-page="${TARGET_PROJECT_ID}"]`);
      expect(new URL(adminPage.url()).pathname).toBe(`/plm/ipd/projects/${TARGET_PROJECT_ID}`);

      const backButton = adminPage
        .locator(`[data-project-detail-page="${TARGET_PROJECT_ID}"] button`, { hasText: '项目' })
        .first();
      await backButton.click();
      await adminPage.waitForSelector(`button[data-open-proj="${TARGET_PROJECT_ID}"]`);
      expect(new URL(adminPage.url()).pathname).toBe('/plm/ipd/projects');

      // Filter ("合成声学") and page 2 (PRJ-SYN-022 visible) are preserved on return
      await expect(adminPage.locator('input[placeholder="项目名称、编号或负责人"]')).toHaveValue('合成声学');
      await expect(adminPage.locator(`button[data-open-proj="${TARGET_PROJECT_ID}"]`)).toBeVisible();

      // Record Batch 0 baseline known-gap: main.sw-content.scrollTop resets to 0 on return
      const scrollAfter = await adminPage.evaluate(() => {
        const main = document.querySelector('main.sw-content');
        return main ? main.scrollTop : -1;
      });
      test.info().annotations.push({
        type: 'known-gap',
        description:
          'P0-R16 Batch 0 baseline: main.sw-content scrollTop resets to 0 on project detail back; must restore before Batch 3 route swap',
      });
      expect(scrollBefore).toBeGreaterThan(0);
      expect(typeof scrollAfter).toBe('number');

      // Confirm Member session remained isolated throughout
      expect(await memberPage.locator('.sw-nav-user-name').textContent()).toContain('Ben Member');
      expect(await memberPage.evaluate(() => document.body.innerText)).not.toContain(TARGET_PROJECT_RENAMED);

      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await adminContext.close();
      await memberContext.close();
    }
  });

  test('2. account switch enforces 0-frame anti-flash when delayed admin response resolves after switching to member', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    let holdNextAdminSummary = false;
    let releaseDelayedAdminSummary = null;
    let delayedSummaryCapturedResolve = null;
    const delayedSummaryCaptured = new Promise((resolve) => {
      delayedSummaryCapturedResolve = resolve;
    });

    await page.route('**/api/hubWorkbench:summary*', async (route) => {
      const authHeader = route.request().headers().authorization || '';
      const isAdminReq = authHeader.includes(spaAccounts.admin.token);
      if (isAdminReq && holdNextAdminSummary) {
        holdNextAdminSummary = false;
        delayedSummaryCapturedResolve?.();
        await new Promise((resolve) => {
          releaseDelayedAdminSummary = resolve;
        });
        await route
          .fulfill({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: JSON.stringify({
              data: {
                entries: [
                  {
                    id: 'mod-admin-leak',
                    name: DELAYED_LEAK_MARKER,
                    group: 'strategy',
                  },
                ],
              },
            }),
          })
          .catch(() => {});
        return;
      }
      await route.continue();
    });

    // 1. Admin logs into /hub WITHOUT addInitScript so subsequent goto() never overwrites token back to Admin
    await signInWithoutInitScript(page, spaAccounts.admin);
    await page.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');
    await expect(page.locator('.sw-nav-user-name')).toContainText('Ada Admin');

    // 2. Trigger an in-flight admin hubWorkbench:summary request and hold it
    holdNextAdminSummary = true;
    await page.getByRole('button', { name: '刷新' }).click();
    await delayedSummaryCaptured;

    // 3. Sign out Admin via API and switch storage to Member (same pattern as 05-workbench-web-spa.spec.js)
    await page.evaluate(
      async ({ nextToken, nextRole, leakMarker }) => {
        window.__IN_PAGE_LEAKS__ = [];
        const scan = () => {
          const text = document.body?.innerText || '';
          if (text.includes('Ada Admin')) window.__IN_PAGE_LEAKS__.push('Ada Admin');
          if (text.includes(leakMarker)) window.__IN_PAGE_LEAKS__.push(leakMarker);
        };
        await fetch('/api/auth:signOut', {
          method: 'POST',
          headers: { Authorization: `Bearer ${window.localStorage.getItem('NOCOBASE_TOKEN') || ''}` },
        });
        window.localStorage.setItem('NOCOBASE_TOKEN', nextToken);
        window.localStorage.setItem('NOCOBASE_ROLE', nextRole);
        window.dispatchEvent(new Event('sw:workbench-auth-changed'));
        const obs = new MutationObserver(scan);
        obs.observe(document.documentElement, { childList: true, subtree: true });
        requestAnimationFrame(scan);
      },
      {
        nextToken: spaAccounts.member.token,
        nextRole: spaAccounts.member.role,
        leakMarker: DELAYED_LEAK_MARKER,
      },
    );

    // Wait for Member identity to take over in-page, then release the stale admin response
    await expect(page.locator('.sw-nav-user-name')).toContainText('Ben Member');
    releaseDelayedAdminSummary?.();
    await page.waitForTimeout(250);

    const inPageLeaks = await page.evaluate(() => window.__IN_PAGE_LEAKS__ || []);
    expect(inPageLeaks).toEqual([]);

    // 4. Attach 0-frame leak observer (WITHOUT touching localStorage) and verify fresh /hub load stays Member
    await page.addInitScript((leakMarker) => {
      window.__ISOLATION_LEAKS__ = [];
      const check = () => {
        const text = document.body?.innerText || '';
        if (text.includes('Ada Admin')) window.__ISOLATION_LEAKS__.push('Ada Admin');
        if (text.includes(leakMarker)) window.__ISOLATION_LEAKS__.push(leakMarker);
      };
      const obs = new MutationObserver(check);
      document.addEventListener('DOMContentLoaded', () => {
        check();
        obs.observe(document.documentElement, { childList: true, subtree: true });
      });
      requestAnimationFrame(check);
    }, DELAYED_LEAK_MARKER);

    await page.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');
    await expect(page.locator('.sw-nav-user-name')).toContainText('Ben Member');

    const postNavState = await page.evaluate((leakMarker) => {
      const text = document.body?.innerText || '';
      return {
        token: window.localStorage.getItem('NOCOBASE_TOKEN'),
        leaks: window.__ISOLATION_LEAKS__ || [],
        hasAdaAdmin: text.includes('Ada Admin'),
        hasLeakMarker: text.includes(leakMarker),
      };
    }, DELAYED_LEAK_MARKER);

    expect(postNavState.token).toBe(spaAccounts.member.token);
    expect(postNavState.leaks).toEqual([]);
    expect(postNavState.hasAdaAdmin).toBe(false);
    expect(postNavState.hasLeakMarker).toBe(false);
    expect(pageErrors).toEqual([]);
  });

  test('3. cold-start legacy routes canonicalize cleanly with query and hash preserved', async ({ browser }) => {
    const cases = [
      {
        entry: '/rd/ipd/projects?tab=list#top',
        expected: '/plm/ipd/projects?tab=list#top',
        selector: '[data-sw-view="rd"]',
      },
      {
        entry: '/rd-workbench/ipd/projects?view=board#sec1',
        expected: '/plm/ipd/projects?view=board#sec1',
        selector: '[data-sw-view="rd"]',
      },
      {
        entry: '/ontology-workbench/crosswalk?q=1#row2',
        expected: '/platform/crosswalk?q=1#row2',
        selector: '[data-sw-view="platform"] .cry-ont-root',
      },
      {
        entry: '/platform/design-system?panel=tokens#colors',
        expected: '/design?panel=tokens#colors',
        selector: '[data-sw-view="components"]',
      },
      {
        entry: '/my',
        expected: '/hub',
        selector: '.sw-shell-root[data-sw-domain="hub"]',
      },
    ];

    for (const item of cases) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const pageErrors = [];
      const consoleErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });

      try {
        await signInWithoutInitScript(page, spaAccounts.admin);
        await page.goto(`${serverHandle.baseUrl}${item.entry}`, { waitUntil: 'networkidle' });
        await page.waitForSelector(item.selector);
        const current = new URL(page.url());
        expect(current.pathname + current.search + current.hash).toBe(item.expected);
        expect(pageErrors).toEqual([]);
        expect(consoleErrors).toEqual([]);
      } finally {
        await context.close();
      }
    }

    // Unauthenticated cold-start on legacy route preserves original path in signin redirect
    const anonContext = await browser.newContext();
    const anonPage = await anonContext.newPage();
    try {
      await anonPage.goto(`${serverHandle.baseUrl}/rd/ipd/projects?tab=list#top`, { waitUntil: 'networkidle' });
      await anonPage.waitForSelector('[data-testid="signin-page"]');
      const signinUrl = new URL(anonPage.url());
      expect(signinUrl.pathname).toBe('/signin');
      expect(signinUrl.searchParams.get('redirect')).toContain('/rd/ipd/projects?tab=list');
    } finally {
      await anonContext.close();
    }
  });

  test('4. /planning/markets/2026 respects dual planning basePath (/plan redirect vs /planning stay)', async ({ browser }) => {
    const entry = '/planning/markets/2026?tab=overview&region=cn#sec1';

    // Case A: bootstrap planning domain uses basePath "/plan" -> redirects to /plan/markets/2026
    const planContext = await browser.newContext();
    const planPage = await planContext.newPage();
    const planErrors = [];
    planPage.on('pageerror', (err) => planErrors.push(err.message));
    try {
      await signInWithoutInitScript(planPage, spaAccounts.admin);
      await planPage.goto(`${serverHandle.baseUrl}${entry}`, { waitUntil: 'networkidle' });
      await planPage.waitForSelector('[data-sw-view="planning"]');
      const urlA = new URL(planPage.url());
      expect(urlA.pathname + urlA.search + urlA.hash).toBe('/plan/markets/2026?tab=overview&region=cn#sec1');
      expect(planErrors).toEqual([]);
    } finally {
      await planContext.close();
    }

    // Case B: bootstrap planning domain uses basePath "/planning" -> stays on /planning/markets/2026
    const legacyContext = await browser.newContext();
    const legacyPage = await legacyContext.newPage();
    const legacyErrors = [];
    legacyPage.on('pageerror', (err) => legacyErrors.push(err.message));
    try {
      await legacyPage.route('**/api/workbenchShell:bootstrap*', async (route) => {
        const res = await route.fetch();
        const body = await res.json();
        if (body?.data && Array.isArray(body.data.domains)) {
          body.data.domains = body.data.domains.map((domain) =>
            domain.id === 'planning'
              ? {
                  ...domain,
                  basePath: '/planning',
                  menus: [
                    { key: 'overview', label: 'Planning Overview', path: '/planning' },
                    { key: 'annual', label: 'Annual Plan', path: '/planning/annual' },
                    { key: 'markets', label: 'Market Insights', path: '/planning/markets' },
                  ],
                }
              : domain,
          );
        }
        await route.fulfill({
          status: res.status(),
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify(body),
        });
      });

      await signInWithoutInitScript(legacyPage, spaAccounts.admin);
      await legacyPage.goto(`${serverHandle.baseUrl}${entry}`, { waitUntil: 'networkidle' });
      await legacyPage.waitForSelector('[data-sw-view="planning"]');
      const urlB = new URL(legacyPage.url());
      expect(urlB.pathname + urlB.search + urlB.hash).toBe(entry);
      expect(legacyErrors).toEqual([]);
    } finally {
      await legacyContext.close();
    }
  });
});
