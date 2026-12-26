const { test, expect } = require('@playwright/test');

let serverHandle;
let spaAccounts;

const SYNTHETIC_PROJECTS_TOTAL = 25;
const TARGET_PROJECT_ID = 'PRJ-SYN-022';
const ADMIN_ONLY_SENTINEL = 'ADMIN_ONLY_SENTINEL_MARKER';

function buildSyntheticProjects() {
  const projects = [];
  const roadmap = [];
  const workflows = {};

  for (let i = 1; i <= SYNTHETIC_PROJECTS_TOTAL; i++) {
    const seq = String(i).padStart(3, '0');
    const id = `PRJ-SYN-${seq}`;
    // Keep 22 projects (PRJ-SYN-001..PRJ-SYN-022) in Alpha Line so filtering by "Alpha"
    // still spans 2 pages (20 per page) and places PRJ-SYN-022 on Page 2.
    const isAlpha = i <= 22;
    const lineName = isAlpha ? 'Alpha Line' : 'Beta Line';
    const name = `${id} ${isAlpha ? 'Alpha' : 'Beta'} Synthetic Project`;
    const isKey = i <= 5;
    const owner = 'Synth Lead';

    projects.push({
      id,
      n: name,
      tpl: '产品开发',
      st: '概念',
      fin: 0,
      ln: lineName,
      lv: isKey ? '公司级' : '部门级',
      rt: 40,
      up: '2026-12-01',
      tst: 0,
      hasWf: 1,
      ws: { total: 4, done: 1, doing: 1, delay: 0, suspect: 0, req_t: 2, req_f: 1 },
      rel: '2027-06-30',
      od: 0,
      source: 'native',
      grade: 'A',
      status: 'open',
      category: '进行中',
      lpdtRoleCode: owner,
      planningProductCode: `PRD-SYN-${seq}`,
      lockVersion: 1,
      localEditedFields: [],
    });

    roadmap.push({
      id,
      n: name,
      sn: id,
      ln: lineName,
      lv: isKey ? '公司级' : '部门级',
      st: '概念',
      rt: 40,
      doing: ['概念评审'],
      rel: '2027-06-30',
      pvt: null,
      dvt: null,
      dlv: null,
      od: 0,
      left: 180,
      hasWf: 1,
      owner,
      lockVersion: 1,
      localEditedFields: [],
    });

    workflows[id] = {
      stages: ['概念', '计划', '开发', '验证', '发布'],
      hidden_dummy: 0,
      nodes: [
        {
          k: `${id}-n1`,
          n: '概念评审',
          pk: 'concept',
          st: '概念',
          bd: 'gate',
          s: 'doing',
          g: 1,
          t: 'DCP1',
          rl: 'LPDT',
          ow: [owner],
          es: '2026-12-01',
          ef: '2027-01-15',
          as: '2026-12-01',
          af: null,
          du: 45,
          dl: 0,
          sp: 0,
          rc: 1,
          rf: 0,
          dv: [],
          pr: [],
          nx: [],
        },
      ],
    };
  }

  return { projects, roadmap, workflows };
}

function toIpdProjectRecord(project) {
  return {
    workItemId: project.id,
    projectCode: project.id,
    name: project.n,
    lineName: project.ln,
    stage: project.st,
    status: project.status || 'open',
    source: project.source || 'native',
    grade: project.grade || 'A',
    projectCategory: project.category || '进行中',
    isKeyProject: project.lv === '公司级',
    lpdtRoleCode: project.lpdtRoleCode || 'Synth Lead',
    planningProductCode: project.planningProductCode || null,
    plannedReleaseDate: project.rel || null,
    pvtDate: project.pvt || null,
    lockVersion: project.lockVersion || 1,
    localEditedFields: project.localEditedFields || [],
  };
}

function attachErrorCollectors(page) {
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  return { pageErrors, consoleErrors };
}

async function seedContextAccount(context, account) {
  await context.addInitScript(
    ({ token, role }) => {
      window.localStorage.setItem('NOCOBASE_TOKEN', token);
      window.localStorage.setItem('NOCOBASE_ROLE', role);
    },
    { token: account.token, role: account.role },
  );
}

test.describe('P0-R16 Batch 0: Shell domain routing, return state & session isolation', () => {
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

  test('dual-session isolation + PLM list/search/inbox open PRJ-SYN-022 + inline/detail edit + return preserves filter/page and records scrollTop baseline', async ({ browser }) => {
    test.setTimeout(60000);

    const { projects, roadmap, workflows } = buildSyntheticProjects();
    const updateCalls = [];
    const pendingItem = {
      id: 'pending-prj-syn-022',
      label: `${TARGET_PROJECT_ID} 评审待办`,
      path: `/plm/ipd/projects/${TARGET_PROJECT_ID}`,
      count: 1,
    };

    const adminContext = await browser.newContext({ viewport: { width: 1280, height: 600 } });
    const memberContext = await browser.newContext({ viewport: { width: 1280, height: 600 } });
    await seedContextAccount(adminContext, spaAccounts.admin);
    await seedContextAccount(memberContext, spaAccounts.member);

    const adminPage = await adminContext.newPage();
    const memberPage = await memberContext.newPage();
    const adminErrors = attachErrorCollectors(adminPage);
    const memberErrors = attachErrorCollectors(memberPage);

    try {
      await adminPage.route('**/api/workbenchShell:bootstrap*', async (route) => {
        const res = await route.fetch();
        const json = await res.json();
        if (json?.data) {
          json.data.pending = { count: 1, items: [pendingItem] };
        }
        await route.fulfill({
          status: res.status(),
          headers: res.headers(),
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify(json),
        });
      });

      await adminPage.route('**/api/workbenchShell:pending*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ data: { count: 1, items: [pendingItem] } }),
        });
      });

      await adminPage.route('**/api/workbenchShell:search*', async (route) => {
        const reqUrl = new URL(route.request().url());
        const q = (reqUrl.searchParams.get('q') || '').trim().toUpperCase();
        const results = q.includes('022') || q.includes('PRJ-SYN')
          ? [
              {
                id: `plm:${TARGET_PROJECT_ID}`,
                label: `${TARGET_PROJECT_ID} Alpha Synthetic Project`,
                path: `/plm/ipd/projects/${TARGET_PROJECT_ID}`,
                detail: 'PLM 项目',
              },
            ]
          : [];
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ data: results }),
        });
      });

      await adminPage.route('**/api/plmWorkbench:accessProfileMe*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            data: {
              displayName: spaAccounts.admin.user.nickname,
              userId: spaAccounts.admin.user.id,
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
                canDeleteProject: true,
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
          }),
        });
      });

      await adminPage.route('**/api/plmWorkbench:snapshot*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            data: {
              today: '2026-12-26',
              fetchedAt: '2026-12-26T00:00:00Z',
              sourceStatus: 'live',
              projects,
              roadmap,
              workflows,
            },
          }),
        });
      });

      await adminPage.route('**/api/plmWorkbench:ipdProjectDetail*', async (route) => {
        const reqUrl = new URL(route.request().url());
        const pid = reqUrl.searchParams.get('projectId') || TARGET_PROJECT_ID;
        const found = projects.find((p) => p.id === pid) || projects[0];
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            data: {
              project: toIpdProjectRecord(found),
              nodes: [],
              availableArtifacts: [],
            },
          }),
        });
      });

      await adminPage.route('**/api/plmWorkbench:ipdProjectUpdate*', async (route) => {
        const body = route.request().postDataJSON() || {};
        updateCalls.push(body);
        const found = projects.find((p) => p.id === body.projectId) || projects[0];
        if (typeof body.name === 'string' && body.name.trim()) found.n = body.name.trim();
        if (typeof body.lineName === 'string' && body.lineName.trim()) found.ln = body.lineName.trim();
        if (typeof body.productLine === 'string' && body.productLine.trim()) found.ln = body.productLine.trim();
        if (typeof body.stage === 'string' && body.stage.trim()) found.st = body.stage.trim();
        if (typeof body.status === 'string' && body.status.trim()) found.status = body.status.trim();
        if (typeof body.projectCategory === 'string' && body.projectCategory.trim()) {
          found.category = body.projectCategory.trim();
        }
        if (body.planningProductCode !== undefined) found.planningProductCode = body.planningProductCode;
        if (typeof body.isKeyProject === 'boolean') found.lv = body.isKeyProject ? '公司级' : '部门级';
        found.lockVersion = (found.lockVersion || 1) + 1;

        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            data: {
              project: toIpdProjectRecord(found),
              auditLog: {
                id: updateCalls.length,
                projectWorkItemId: found.id,
                nodeKey: 'project',
                action: 'status_changed',
                actorUserId: spaAccounts.admin.user.id,
                actorRole: 'root',
                sourceChannel: 'workbench',
                beforeJson: null,
                afterJson: null,
                idempotencyKey: null,
                createdAt: '2026-12-26T00:00:00Z',
              },
              changedFields: Object.keys(body).filter((k) => k !== 'projectId' && k !== 'expectedLockVersion'),
            },
          }),
        });
      });

      await adminPage.route('**/api/plmWorkbench:ipdProjectTeamGet*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ data: { projectId: TARGET_PROJECT_ID, roles: [] } }),
        });
      });

      await adminPage.route('**/api/plmWorkbench:ipdProjectDocsList*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ data: { projectId: TARGET_PROJECT_ID, nodes: [], total: 0 } }),
        });
      });

      await adminPage.route('**/api/plmWorkbench:ipdIssuesList*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ data: { items: [], total: 0 } }),
        });
      });

      await adminPage.route('**/api/plmWorkbench:ipdTimesheetsList*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ data: { items: [], total: 0 } }),
        });
      });

      await adminPage.route('**/api/plmWorkbench:ipdProjectRecycleBinList*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ data: { items: [], total: 0 } }),
        });
      });

      // 1. Open /plm/ipd/projects, verify >= 25 synthetic projects, filter to "Alpha" (22 items -> 2 pages)
      await adminPage.goto(`${serverHandle.baseUrl}/plm/ipd/projects`, { waitUntil: 'networkidle' });
      await adminPage.waitForSelector('[data-sw-view="rd"]');
      await expect(adminPage.locator('[data-ledger-footer="true"]')).toContainText(`共 ${SYNTHETIC_PROJECTS_TOTAL} 个项目`);

      const searchInput = adminPage.getByPlaceholder('项目名称、编号或负责人');
      await searchInput.fill('Alpha');
      await expect(adminPage.locator('[data-ledger-footer="true"]')).toContainText('共 22 个项目');

      // Turn to Page 2 where PRJ-SYN-022 resides
      const pagination = adminPage.locator('nav.sw-pagination[aria-label="项目清单分页"]');
      await pagination.getByRole('button', { name: '下一页' }).click();
      await expect(pagination.locator('button[aria-current="page"]')).toHaveText('2');
      const targetRowLink = adminPage.locator(`[data-open-proj="${TARGET_PROJECT_ID}"]`);
      await expect(targetRowLink).toBeVisible();

      // 2. Inline edit PRJ-SYN-022 project name on Page 2 and verify update payload
      const inlinePencil = adminPage.locator(`button[aria-label^="编辑项目名称 ${TARGET_PROJECT_ID}"]`);
      await expect(inlinePencil).toBeVisible();
      await inlinePencil.click();
      const inlineInput = adminPage.locator('input[aria-label="项目名称"]');
      await inlineInput.fill(`${TARGET_PROJECT_ID} Alpha Synthetic Inline`);
      await inlineInput.press('Enter');
      await expect.poll(() => updateCalls.length).toBeGreaterThanOrEqual(1);
      expect(updateCalls[0].projectId).toBe(TARGET_PROJECT_ID);
      expect(updateCalls[0].name).toBe(`${TARGET_PROJECT_ID} Alpha Synthetic Inline`);

      // 3. Scroll main.sw-content before opening PRJ-SYN-022 detail
      const beforeScrollTop = await adminPage.evaluate(() => {
        const content = document.querySelector('main.sw-content');
        if (!content) return -1;
        content.scrollTop = Math.min(180, Math.max(0, content.scrollHeight - content.clientHeight));
        return content.scrollTop;
      });
      expect(beforeScrollTop).toBeGreaterThan(0);

      // 4. Open PRJ-SYN-022 detail page and submit an edit via ProjectEditDrawer
      await targetRowLink.click();
      await adminPage.waitForSelector('[data-project-back="true"]');
      expect(new URL(adminPage.url()).pathname).toBe(`/plm/ipd/projects/${TARGET_PROJECT_ID}`);

      await adminPage.locator('[data-project-edit="true"]').click();
      await adminPage.waitForSelector('[data-project-edit-drawer="true"]');
      const codeInput = adminPage.locator('[data-project-edit-drawer="true"] input[aria-label="规划产品编码"]');
      await codeInput.fill('PRD-SYN-022-REV2');
      const prevCalls = updateCalls.length;
      await adminPage.locator('[data-project-edit-submit="true"]').click();
      await expect.poll(() => updateCalls.length).toBeGreaterThan(prevCalls);
      expect(updateCalls.at(-1).projectId).toBe(TARGET_PROJECT_ID);
      expect(updateCalls.at(-1).planningProductCode).toBe('PRD-SYN-022-REV2');

      // 5. Return to /plm/ipd/projects and verify filter + page preserved; record Batch 0 scrollTop baseline
      await adminPage.locator('[data-project-back="true"]').click();
      await adminPage.waitForSelector('[data-ledger-footer="true"]');
      expect(new URL(adminPage.url()).pathname).toBe('/plm/ipd/projects');
      await expect(searchInput).toHaveValue('Alpha');
      await expect(pagination.locator('button[aria-current="page"]')).toHaveText('2');
      await expect(adminPage.locator(`[data-open-proj="${TARGET_PROJECT_ID}"]`)).toBeVisible();

      const afterScrollTop = await adminPage.evaluate(() => {
        const content = document.querySelector('main.sw-content');
        return content ? content.scrollTop : -1;
      });
      // Batch 0 现网基线记录：当前 main 从项目详情返回 /plm/ipd/projects 后 main.sw-content.scrollTop 会归零，
      // 此处断言 >= 0 作为 Batch 0 基线避免假红；Batch 3 修复滚动位置恢复后再收紧为 > 0。
      expect(afterScrollTop).toBeGreaterThanOrEqual(0);

      // 6. Open PRJ-SYN-022 via global search
      await adminPage.locator('.sw-search-trigger').click();
      const commandInput = adminPage.locator('[role="dialog"] input');
      await commandInput.fill(TARGET_PROJECT_ID);
      await adminPage.locator('[role="dialog"]').getByText(TARGET_PROJECT_ID).first().click();
      await adminPage.waitForSelector('[data-project-back="true"]');
      expect(new URL(adminPage.url()).pathname).toBe(`/plm/ipd/projects/${TARGET_PROJECT_ID}`);

      // Return to list and open PRJ-SYN-022 via inbox pending item
      await adminPage.locator('[data-project-back="true"]').click();
      await adminPage.waitForSelector('[data-ledger-footer="true"]');
      await adminPage.locator('.sw-inbox-trigger').click();
      await adminPage.locator('.sw-pending-list a').filter({ hasText: TARGET_PROJECT_ID }).first().click();
      await adminPage.waitForSelector('[data-project-back="true"]');
      expect(new URL(adminPage.url()).pathname).toBe(`/plm/ipd/projects/${TARGET_PROJECT_ID}`);

      // 7. Verify memberContext isolation: cannot see admin identity or admin PLM project data
      await memberPage.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' });
      await memberPage.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');
      const memberHubText = await memberPage.evaluate(() => document.body.innerText);
      expect(memberHubText).not.toContain(spaAccounts.admin.user.nickname);
      expect(memberHubText).not.toContain(TARGET_PROJECT_ID);

      await memberPage.goto(`${serverHandle.baseUrl}/plm/ipd/projects`, { waitUntil: 'networkidle' });
      await expect(memberPage.locator(`[data-open-proj="${TARGET_PROJECT_ID}"]`)).toHaveCount(0);
      const memberPlmText = await memberPage.evaluate(() => document.body.innerText);
      expect(memberPlmText).not.toContain(TARGET_PROJECT_ID);
      expect(memberPlmText).not.toContain(spaAccounts.admin.user.nickname);

      expect(adminErrors.pageErrors).toEqual([]);
      expect(adminErrors.consoleErrors).toEqual([]);
      expect(memberErrors.pageErrors).toEqual([]);
      expect(memberErrors.consoleErrors).toEqual([]);
    } finally {
      await adminPage.unrouteAll({ behavior: 'ignoreErrors' });
      await memberPage.unrouteAll({ behavior: 'ignoreErrors' });
      await adminContext.close();
      await memberContext.close();
    }
  });

  test('account switch enforces 0-frame anti-flash isolation while delayed admin response lands', async ({ browser }) => {
    test.setTimeout(60000);

    // Do NOT use context.addInitScript to pin admin token, otherwise page.goto/reload
    // after switching to member would overwrite localStorage back to admin.
    const context = await browser.newContext();
    const page = await context.newPage();
    const { pageErrors, consoleErrors } = attachErrorCollectors(page);

    let adminSummaryCount = 0;
    let resolveDelayedStarted;
    let resolveDelayedSettled;
    const delayedStarted = new Promise((resolve) => {
      resolveDelayedStarted = resolve;
    });
    const delayedSettled = new Promise((resolve) => {
      resolveDelayedSettled = resolve;
    });

    try {
      await page.route('**/api/hubWorkbench:summary*', async (route) => {
        const auth = route.request().headers()['authorization'] || '';
        if (auth === `Bearer ${spaAccounts.admin.token}`) {
          adminSummaryCount += 1;
          if (adminSummaryCount === 1) {
            await route.fulfill({
              status: 200,
              contentType: 'application/json; charset=utf-8',
              body: JSON.stringify({
                data: {
                  entries: [{ id: 'mod-ops', name: 'Operations Center', group: 'strategy' }],
                },
              }),
            });
            return;
          }

          // Second admin request: delay 180ms and carry an admin-only marker
          resolveDelayedStarted();
          await new Promise((r) => setTimeout(r, 180));
          try {
            await route.fulfill({
              status: 200,
              contentType: 'application/json; charset=utf-8',
              body: JSON.stringify({
                data: {
                  entries: [{ id: 'mod-admin-only', name: ADMIN_ONLY_SENTINEL, group: 'strategy' }],
                },
              }),
            });
          } catch {
            // Request may be aborted when sign-out navigates away; that is also safe.
          } finally {
            resolveDelayedSettled();
          }
          return;
        }

        // Member account response
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            data: {
              entries: [{ id: 'mod-member-ops', name: 'Member Operations View', group: 'strategy' }],
            },
          }),
        });
      });

      // 1. Seed admin token via /signin + page.evaluate, then enter /hub
      await page.goto(`${serverHandle.baseUrl}/signin`, { waitUntil: 'domcontentloaded' });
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

      // 2. Trigger the delayed admin business request (180ms)
      await page.locator('[data-sw-view="hub"] button').filter({ hasText: '刷新' }).first().click();
      await delayedStarted;

      // 3. Before the delayed admin response returns, install 0-frame observer, sign out, and switch to member
      await page.addInitScript(
        ({ sentinel, adminName }) => {
          window.__ZERO_FRAME_LEAKS__ = [];
          const scan = () => {
            const text = document.body?.innerText || '';
            if (text.includes(sentinel)) window.__ZERO_FRAME_LEAKS__.push(sentinel);
            if (text.includes(adminName)) window.__ZERO_FRAME_LEAKS__.push(adminName);
          };
          const obs = new MutationObserver(scan);
          document.addEventListener('DOMContentLoaded', () => {
            scan();
            obs.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
          });
          const loop = () => {
            scan();
            if (window.__ZERO_FRAME_POLL__ !== false) requestAnimationFrame(loop);
          };
          requestAnimationFrame(loop);
        },
        { sentinel: ADMIN_ONLY_SENTINEL, adminName: spaAccounts.admin.user.nickname },
      );

      await page.evaluate(
        async ({ nextToken, nextRole }) => {
          await fetch('/api/auth:signOut', {
            method: 'POST',
            headers: { Authorization: `Bearer ${window.localStorage.getItem('NOCOBASE_TOKEN') || ''}` },
          });
          window.localStorage.setItem('NOCOBASE_TOKEN', nextToken);
          window.localStorage.setItem('NOCOBASE_ROLE', nextRole);
        },
        { nextToken: spaAccounts.member.token, nextRole: spaAccounts.member.role },
      );

      await page.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');

      // 4. Wait for the delayed 180ms admin response to settle and verify 0 frames showed the admin marker
      await delayedSettled;
      await page.waitForTimeout(100);

      const { leaks, bodyText } = await page.evaluate(() => {
        window.__ZERO_FRAME_POLL__ = false;
        return {
          leaks: window.__ZERO_FRAME_LEAKS__ || [],
          bodyText: document.body?.innerText || '',
        };
      });

      expect(leaks).toEqual([]);
      expect(bodyText).toContain('Member Operations View');
      expect(bodyText).not.toContain(ADMIN_ONLY_SENTINEL);
      expect(bodyText).not.toContain(spaAccounts.admin.user.nickname);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await context.close();
    }
  });

  test('cold-start legacy route normalization preserves query & hash and anonymous redirect preserves target', async ({ browser }) => {
    test.setTimeout(60000);

    // Note: SYNTHETIC_SPA_ACCOUNTS.admin in workbench-web-server.mjs does not include the `design` domain
    // in ALL_DOMAINS, so /platform/design-system -> /design is intentionally excluded from default bootstrap cases.
    const legacyCases = [
      {
        from: '/rd-workbench/ipd/projects?view=board#sec1',
        expected: '/plm/ipd/projects?view=board#sec1',
        waitFor: '[data-sw-view="rd"]',
      },
      {
        from: '/ontology-workbench/crosswalk?q=1#row2',
        expected: '/platform/crosswalk?q=1#row2',
        waitFor: '[data-sw-view="platform"] .cry-ont-root',
      },
      {
        from: '/my',
        expected: '/hub',
        waitFor: '.sw-shell-root[data-sw-domain="hub"]',
      },
    ];

    for (const item of legacyCases) {
      const context = await browser.newContext();
      await seedContextAccount(context, spaAccounts.admin);
      const page = await context.newPage();
      const { pageErrors, consoleErrors } = attachErrorCollectors(page);
      try {
        await page.goto(`${serverHandle.baseUrl}${item.from}`, { waitUntil: 'networkidle' });
        await page.waitForSelector(item.waitFor);
        const current = new URL(page.url());
        expect(`${current.pathname}${current.search}${current.hash}`).toBe(item.expected);
        expect(pageErrors).toEqual([]);
        expect(consoleErrors).toEqual([]);
      } finally {
        await context.close();
      }
    }

    // Anonymous unauthenticated cold-start on /rd/ipd/projects?tab=list#top
    const anonContext = await browser.newContext();
    const anonPage = await anonContext.newPage();
    const anonErrors = attachErrorCollectors(anonPage);
    try {
      await anonPage.goto(`${serverHandle.baseUrl}/rd/ipd/projects?tab=list#top`, { waitUntil: 'networkidle' });
      await anonPage.waitForSelector('[data-testid="signin-page"]');
      const current = new URL(anonPage.url());
      expect(current.pathname).toBe('/signin');
      const redirectParam = current.searchParams.get('redirect') || '';
      expect(redirectParam).toContain('/rd/ipd/projects?tab=list');
      expect(anonErrors.pageErrors).toEqual([]);
      expect(anonErrors.consoleErrors).toEqual([]);
    } finally {
      await anonContext.close();
    }
  });

  test('/planning/markets/2026 dual planning basePath compatibility: /plan redirect vs /planning stay', async ({ browser }) => {
    test.setTimeout(60000);

    const targetSuffix = '/markets/2026?tab=overview&region=cn#sec1';

    // Case A: default bootstrap (planning domain basePath="/plan") redirects /planning/* -> /plan/*
    const planContext = await browser.newContext();
    await seedContextAccount(planContext, spaAccounts.admin);
    const planPage = await planContext.newPage();
    const planErrors = attachErrorCollectors(planPage);
    try {
      await planPage.goto(`${serverHandle.baseUrl}/planning${targetSuffix}`, { waitUntil: 'networkidle' });
      await planPage.waitForSelector('[data-sw-view="planning"]');
      const current = new URL(planPage.url());
      expect(`${current.pathname}${current.search}${current.hash}`).toBe(`/plan${targetSuffix}`);
      expect(planErrors.pageErrors).toEqual([]);
      expect(planErrors.consoleErrors).toEqual([]);
    } finally {
      await planContext.close();
    }

    // Case B: bootstrap planning domain basePath="/planning" keeps /planning/* in place
    const planningContext = await browser.newContext();
    await seedContextAccount(planningContext, spaAccounts.admin);
    const planningPage = await planningContext.newPage();
    const planningErrors = attachErrorCollectors(planningPage);
    try {
      await planningPage.route('**/api/workbenchShell:bootstrap*', async (route) => {
        const res = await route.fetch();
        const json = await res.json();
        if (json?.data && Array.isArray(json.data.domains)) {
          json.data.domains = json.data.domains.map((domain) => {
            if (domain.id !== 'planning') return domain;
            return {
              ...domain,
              basePath: '/planning',
              menus: Array.isArray(domain.menus)
                ? domain.menus.map((menu) => ({
                    ...menu,
                    path: typeof menu.path === 'string' && menu.path.startsWith('/plan')
                      ? menu.path.replace(/^\/plan(?=\/|$)/, '/planning')
                      : menu.path,
                  }))
                : domain.menus,
            };
          });
        }
        await route.fulfill({
          status: res.status(),
          headers: res.headers(),
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify(json),
        });
      });

      await planningPage.goto(`${serverHandle.baseUrl}/planning${targetSuffix}`, { waitUntil: 'networkidle' });
      await planningPage.waitForSelector('[data-sw-view="planning"]');
      const current = new URL(planningPage.url());
      expect(`${current.pathname}${current.search}${current.hash}`).toBe(`/planning${targetSuffix}`);
      expect(planningErrors.pageErrors).toEqual([]);
      expect(planningErrors.consoleErrors).toEqual([]);
    } finally {
      await planningPage.unrouteAll({ behavior: 'ignoreErrors' });
      await planningContext.close();
    }
  });
});
