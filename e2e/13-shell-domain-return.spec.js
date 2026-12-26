const { test, expect } = require('@playwright/test');

let serverHandle;
let spaAccounts;

function buildSyntheticProjects() {
  const projects = [];
  const roadmap = [];
  const workflows = {};

  for (let i = 1; i <= 25; i += 1) {
    const seq = String(i).padStart(3, '0');
    const id = `PRJ-SYN-${seq}`;
    const isCore = i <= 22;
    const name = isCore ? `合成声学项目 ${seq}` : `外围工具项目 ${seq}`;
    const lineName = isCore ? '核心产线' : '拓展产线';
    const isKey = i === 22 || i % 5 === 0;
    const level = isKey ? '公司级' : '部门级';

    projects.push({
      id,
      n: name,
      tpl: '产品开发流程',
      templateKey: 'product_dev_v1',
      st: '概念',
      fin: 0,
      ln: lineName,
      lv: level,
      rt: 35,
      up: '2026-12-26',
      tst: 0,
      hasWf: 1,
      ws: { total: 2, done: 1, doing: 1, delay: 0, suspect: 0, req_t: 1, req_f: 1 },
      rel: '2026-09-30',
      od: 0,
      source: 'native',
      grade: isKey ? 'A' : 'B',
      status: 'open',
      category: '进行中',
      pvt: '2026-08-15',
      projectMembers: ['Cara Engineer'],
      lpdtRoleCode: 'Cara Engineer',
      planningProductCode: `PRD-SYN-${seq}`,
      lockVersion: 1,
      localEditedFields: [],
    });

    roadmap.push({
      id,
      n: name,
      sn: `SYN-${seq}`,
      ln: lineName,
      lv: level,
      st: '概念',
      rt: 35,
      doing: ['概念立项与需求冻结'],
      rel: '2026-09-30',
      pvt: '2026-08-15',
      dvt: '2026-07-01',
      dlv: '2026-09-30',
      od: 0,
      left: 90,
      hasWf: 1,
      owner: 'Cara Engineer',
      start: '2026-01-10',
      lockVersion: 1,
      localEditedFields: [],
    });

    workflows[id] = {
      stages: ['概念', '计划', '开发', '验证', '发布', '生命周期'],
      hidden_dummy: 0,
      nodes: [
        {
          k: 'node-concept-charter',
          n: '立项任务书编制',
          pk: 'concept',
          st: '概念',
          bd: 'biz',
          s: 'finished',
          g: 0,
          t: '1.1',
          rl: 'LPDT',
          ow: ['Cara Engineer'],
          es: '2026-01-10',
          ef: '2026-02-01',
          as: '2026-01-10',
          af: '2026-01-28',
          du: 22,
          dl: 0,
          sp: 0,
          rc: 1,
          rf: 1,
          dv: [{ n: '立项任务书.md', r: 1, f: [{ name: '立项任务书.md' }] }],
          pr: [],
          nx: ['node-concept-tr1'],
        },
        {
          k: 'node-concept-tr1',
          n: '概念立项与需求冻结',
          pk: 'concept',
          st: '概念',
          bd: 'gate',
          s: 'doing',
          g: 1,
          t: 'TR1',
          rl: 'LPDT',
          ow: ['Cara Engineer'],
          es: '2026-02-02',
          ef: '2026-03-31',
          as: '2026-02-03',
          af: null,
          du: 57,
          dl: 0,
          sp: 0,
          rc: 1,
          rf: 1,
          dv: [{ n: '需求规格书.md', r: 1, f: [{ name: '需求规格书.md' }] }],
          pr: ['node-concept-charter'],
          nx: [],
        },
      ],
    };
  }

  return { projects, roadmap, workflows };
}

function buildIpdDetailPayload(project) {
  return {
    project: {
      id: Number(project.id.slice(-3)) || 22,
      workItemId: project.id,
      name: project.n,
      lineName: project.ln,
      templateKey: project.templateKey || 'product_dev_v1',
      templateName: '产品开发流程',
      source: 'native',
      grade: project.grade || 'A',
      planningProductCode: project.planningProductCode || null,
      projectMembers: project.projectMembers || ['Cara Engineer'],
      lpdtRoleCode: project.lpdtRoleCode || 'Cara Engineer',
      stage: project.st,
      status: 'open',
      projectCategory: project.category || '进行中',
      isKeyProject: project.lv === '公司级',
      plannedReleaseDate: project.rel || '2026-09-30',
      pvtDate: project.pvt || '2026-08-15',
      lockVersion: project.lockVersion || 1,
      localEditedFields: project.localEditedFields || [],
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-12-26T00:00:00Z',
    },
    nodes: [
      {
        id: 101,
        projectWorkItemId: project.id,
        nodeKey: 'node-concept-charter',
        code: '1.1',
        name: '立项任务书编制',
        stageKey: 'concept',
        stageLabel: '概念',
        laneKey: 'biz',
        nodeType: 'activity',
        status: 'done',
        source: 'native',
        ownerRole: 'LPDT',
        ownerName: 'Cara Engineer',
        isTailoredOut: false,
        plannedStart: '2026-01-10',
        plannedEnd: '2026-02-01',
        actualStart: '2026-01-10',
        actualEnd: '2026-01-28',
        progressDone: 1,
        progressTotal: 1,
        lockVersion: 1,
        autoRules: [],
        deliverables: [
          {
            id: 1001,
            projectWorkItemId: project.id,
            nodeKey: 'node-concept-charter',
            deliverableName: '立项任务书.md',
            artifactKind: 'document',
            artifactRefId: `doc-${project.id}-charter`,
            isRequired: true,
            lastVerifiedStatus: 'pass',
            lastVerifiedAt: '2026-01-28T00:00:00Z',
            boundByUserId: 'spa-u-admin',
            boundByRole: 'LPDT',
          },
        ],
        criteria: [],
        comments: [],
        auditLogs: [],
      },
      {
        id: 102,
        projectWorkItemId: project.id,
        nodeKey: 'node-concept-tr1',
        code: 'TR1',
        name: '概念立项与需求冻结',
        stageKey: 'concept',
        stageLabel: '概念',
        laneKey: 'gate',
        nodeType: 'gate',
        status: 'in_progress',
        source: 'native',
        ownerRole: 'LPDT',
        ownerName: 'Cara Engineer',
        isTailoredOut: false,
        plannedStart: '2026-02-02',
        plannedEnd: '2026-03-31',
        actualStart: '2026-02-03',
        actualEnd: null,
        progressDone: 1,
        progressTotal: 1,
        lockVersion: 1,
        preReviewStage: '立项',
        autoRules: [],
        deliverables: [
          {
            id: 1002,
            projectWorkItemId: project.id,
            nodeKey: 'node-concept-tr1',
            deliverableName: '需求规格书.md',
            artifactKind: 'document',
            artifactRefId: `doc-${project.id}-req`,
            isRequired: true,
            lastVerifiedStatus: 'pass',
            lastVerifiedAt: '2026-02-10T00:00:00Z',
            boundByUserId: 'spa-u-admin',
            boundByRole: 'LPDT',
          },
        ],
        criteria: [
          {
            id: 2001,
            projectWorkItemId: project.id,
            nodeKey: 'node-concept-tr1',
            itemKey: 'crit-tr1-scope',
            stage: '立项',
            sortOrder: 1,
            title: '立项范围与目标一致',
            isVeto: false,
            checkMode: 'manual',
            relatedDocs: ['需求规格书.md'],
            criteriaPrompt: '核对立项目标与产品线规划一致',
            verdict: 'pass',
            isChecked: true,
            checkedByRole: 'LPDT',
            checkedByUserId: 'spa-u-admin',
            checkedAt: '2026-02-10T00:00:00Z',
            evidenceNote: '已确认',
          },
        ],
        comments: [],
        auditLogs: [],
      },
    ],
    availableArtifacts: [],
  };
}

function buildProjectDocsPayload(project) {
  return {
    project: {
      projectId: project.id,
      name: project.n,
      stage: project.st,
      status: 'open',
      source: 'native',
    },
    stages: [
      { stageKey: 'concept', stageLabel: '概念', nodeCount: 2, uploadedCount: 2, totalCount: 2 },
    ],
    nodes: [
      {
        nodeKey: 'node-concept-charter',
        code: '1.1',
        name: '立项任务书编制',
        stageKey: 'concept',
        stageLabel: '概念',
        nodeType: 'activity',
        status: 'done',
        ownerRole: 'LPDT',
      },
      {
        nodeKey: 'node-concept-tr1',
        code: 'TR1',
        name: '概念立项与需求冻结',
        stageKey: 'concept',
        stageLabel: '概念',
        nodeType: 'gate',
        status: 'in_progress',
        ownerRole: 'LPDT',
      },
    ],
    items: [],
    total: 0,
    byNodeSummary: {},
  };
}

async function installPlmRouteMocks(page, state, options = {}) {
  const { account = spaAccounts.admin, extraSnapshotHandler } = options;

  await page.route('**/api/plmWorkbench:*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const action = url.pathname.split(':').pop() || '';
    const json = (data) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ data }),
      });

    if (action === 'snapshot') {
      if (extraSnapshotHandler) {
        const handled = await extraSnapshotHandler(route, req, url);
        if (handled) return;
      }
      return json({
        today: '2026-12-26',
        fetchedAt: '2026-12-26T00:00:00Z',
        sourceStatus: 'live',
        projects: state.projects,
        roadmap: state.roadmap,
        workflows: state.workflows,
      });
    }

    if (action === 'accessProfileMe') {
      const isAdmin = account.user.roles.includes('root');
      return json({
        userId: account.user.id,
        roles: account.user.roles,
        standardRoles: isAdmin ? ['rd_admin'] : ['rd_viewer'],
        primaryRole: isAdmin ? 'rd_admin' : 'rd_viewer',
        primaryRoleLabel: isAdmin ? '研发管理员' : '研发查看者',
        isAdmin,
        capabilities: {
          canViewWorkbench: true,
          canWriteWorkbench: isAdmin,
          canFreezeBaseline: isAdmin,
          canApproveTr: isAdmin,
          canManageAccess: isAdmin,
          canDeleteProject: isAdmin,
          canViewBusinessFinancials: isAdmin,
          canEditBusinessFinancials: isAdmin,
          canManageTemplates: isAdmin,
        },
      });
    }

    if (action === 'ipdProjectDetail') {
      const projectId = url.searchParams.get('projectId') || 'PRJ-SYN-022';
      const project = state.projects.find((p) => p.id === projectId) || state.projects[21];
      return json(buildIpdDetailPayload(project));
    }

    if (action === 'ipdProjectDocsList') {
      const projectId = url.searchParams.get('projectId') || 'PRJ-SYN-022';
      const project = state.projects.find((p) => p.id === projectId) || state.projects[21];
      return json(buildProjectDocsPayload(project));
    }

    if (action === 'ipdIssuesList') {
      return json({ items: [], total: 0, criticalOpenCount: 0, openCount: 0 });
    }

    if (action === 'ipdTimesheetList') {
      return json({ items: [], total: 0, totalHours: 16, scope: 'all' });
    }

    if (action === 'ipdProjectTeamGet') {
      const projectId = url.searchParams.get('projectId') || 'PRJ-SYN-022';
      return json({
        projectId,
        members: [
          {
            id: 1,
            roleKey: 'lpdt',
            roleName: 'LPDT',
            userId: account.user.id,
            displayName: account.user.nickname,
            sortOrder: 1,
          },
        ],
        roleGroups: [],
        roles: [],
      });
    }

    if (action === 'ipdTrEvaluate') {
      const projectId = url.searchParams.get('projectId') || 'PRJ-SYN-022';
      const nodeKey = url.searchParams.get('nodeKey') || 'node-concept-tr1';
      return json({
        projectId,
        nodeKey,
        nodeName: '概念立项与需求冻结',
        stageName: '概念',
        canPass: true,
        blockers: [],
        vetoFailures: [],
        checks: [],
        summary: {
          totalChecks: 1,
          passedChecks: 1,
          failedChecks: 0,
          pendingChecks: 0,
          vetoFailureCount: 0,
        },
        evaluatedAt: '2026-12-26T00:00:00Z',
      });
    }

    if (action === 'ipdProjectUpdate') {
      const body = req.postDataJSON() || {};
      const pid = body.projectId || 'PRJ-SYN-022';
      const proj = state.projects.find((p) => p.id === pid);
      if (proj) {
        if (typeof body.name === 'string' && body.name.trim()) proj.n = body.name.trim();
        if (typeof body.productLine === 'string') proj.ln = body.productLine;
        if (typeof body.stage === 'string') proj.st = body.stage;
        if (typeof body.projectCategory === 'string') proj.category = body.projectCategory;
        if (typeof body.isKeyProject === 'boolean') proj.lv = body.isKeyProject ? '公司级' : '部门级';
        proj.lockVersion = (proj.lockVersion || 1) + 1;
        proj.localEditedFields = Array.from(new Set([...(proj.localEditedFields || []), 'name']));
        const rm = state.roadmap.find((r) => r.id === pid);
        if (rm) rm.n = proj.n;
      }
      const target = proj || state.projects[21];
      return json({
        project: {
          workItemId: target.id,
          name: target.n,
          lineName: target.ln,
          templateKey: target.templateKey,
          templateName: '产品开发流程',
          source: 'native',
          grade: target.grade,
          planningProductCode: target.planningProductCode,
          lpdtRoleCode: target.lpdtRoleCode,
          stage: target.st,
          status: 'open',
          projectCategory: target.category,
          isKeyProject: target.lv === '公司级',
          plannedReleaseDate: target.rel,
          lockVersion: target.lockVersion,
          localEditedFields: target.localEditedFields,
        },
        auditLog: {
          id: 9001,
          projectWorkItemId: target.id,
          nodeKey: '',
          action: 'status_changed',
          actorUserId: account.user.id,
          actorRole: 'root',
          sourceChannel: 'workbench',
          beforeJson: null,
          afterJson: { name: target.n },
          idempotencyKey: null,
          createdAt: '2026-12-26T00:00:00Z',
        },
        changedFields: ['name'],
      });
    }

    if (action === 'ipdNodeAgentDrawer') {
      const projectId = url.searchParams.get('projectId') || 'PRJ-SYN-022';
      const nodeKey = url.searchParams.get('nodeKey') || 'node-concept-tr1';
      return json({
        projectId,
        nodeKey,
        nodeReadonly: false,
        deliverables: [],
        latestReviewFinding: null,
      });
    }

    if (action === 'ipdFormalReviewGet') {
      const projectId = url.searchParams.get('projectId') || 'PRJ-SYN-022';
      const nodeKey = url.searchParams.get('nodeKey') || 'node-concept-tr1';
      return json({
        roundId: null,
        projectId,
        nodeKey,
        roundNo: 0,
        status: 'not_started',
        startedAt: null,
        closedAt: null,
        snapshot: null,
        report: null,
        items: [],
      });
    }

    if (action === 'ipdProjectRecycleBinList') {
      return json({ items: [], total: 0, page: 1, pageSize: 1 });
    }

    if (action === 'ipdEmployeeDirectory') {
      return json({
        items: [
          { userId: 'spa-u-admin', name: 'Ada Admin', departmentName: '研发部', source: 'directory' },
          { userId: 'spa-u-rd', name: 'Cara Engineer', departmentName: '研发部', source: 'directory' },
        ],
        total: 2,
        source: 'directory',
      });
    }

    if (action === 'insightsList') {
      return json({ items: [], total: 0, summary: { openP0P1: 0, total: 0 } });
    }

    if (action === 'preResearchAccess') {
      return json({ allowed: true });
    }

    if (action === 'productCatalogList') {
      return json({
        items: [],
        total: 0,
        productLines: [],
        ontologyAvailable: false,
        planningAvailable: false,
        unlinkedProjects: [],
        financialsRestricted: false,
      });
    }

    if (action === 'adminConfigRuntime') {
      return json({});
    }

    if (action === 'ipdTasksList' || action === 'ipdRisksList' || action === 'ipdRequirementsList') {
      return json({ items: [], total: 0 });
    }

    if (action === 'ipdWorkItemHistory' || action.toLowerCase().includes('comment')) {
      return json({ items: [], comments: [], total: 0 });
    }

    return route.continue();
  });
}

async function installPlanRouteMocks(page) {
  const primaryCells = [
    {
      cell_key: 'APP-01|IND-01',
      application_id: 'APP-01',
      application_name: '工业检测',
      industry_id: 'IND-01',
      industry_name: '新能源制造',
      global_market_size_yi: 120.5,
      serviceable_market_size_yi: 42.0,
      our_revenue_2025_yi: 3.6,
      competitor_revenue_allocated_yi: 18.4,
      competitor_count: 4,
      coverage_gap: true,
      our_solutions_on_sale: 0,
      our_solutions_planned: 2,
    },
    {
      cell_key: 'APP-02|IND-01',
      application_id: 'APP-02',
      application_name: '产线声纹监测',
      industry_id: 'IND-01',
      industry_name: '新能源制造',
      global_market_size_yi: 85.0,
      serviceable_market_size_yi: 28.0,
      our_revenue_2025_yi: 6.2,
      competitor_revenue_allocated_yi: 11.0,
      competitor_count: 2,
      coverage_gap: false,
      our_solutions_on_sale: 1,
      our_solutions_planned: 1,
    },
  ];

  const handlePlanRoute = async (route) => {
    const url = new URL(route.request().url());
    const action = url.pathname.split(':').pop() || '';
    const json = (data) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ data }),
      });

    if (action === 'marketCells') {
      const level = url.searchParams.get('level');
      return json({
        rows: level === '2' ? [] : primaryCells,
        aliases: { application: {}, industry: {} },
      });
    }

    if (action === 'marketDetail') {
      return json({
        ...primaryCells[0],
        solutions: [{ id: 'SOL-01', name: '声学在线质检方案', status: '规划中' }],
        competitors: [{ company_id: 'CMP-01', name: '合成竞品甲', allocated_revenue_yi: 9.2, presence: '在位' }],
        parentCompetitors: [],
        row_only_competitors: [],
        other_allocated_companies: [],
        segment_markets: [],
        amount_rule: '按行业口径汇总',
      });
    }

    if (action === 'units') {
      return json([{ id: 'BU-A', name: 'Core Line', scope: 'line', aliases: [] }]);
    }

    if (action === 'overview') {
      return json({ years: [2026], company: null, lines: [], support: [] });
    }

    if (action === 'annualMy') {
      return json({ units: [], collaborations: [] });
    }

    if (action === 'targetComparison') {
      return json({ lines: [], rows: [] });
    }

    if (action === 'annualMaterials' || action === 'companyArchitecture' || action === 'productLines' || action === 'annualQueue') {
      return json([]);
    }

    if (action === 'catalog') {
      return json(null);
    }

    if (action === 'cbb') {
      return json({ available: true, items: [] });
    }

    if (action === 'techTree') {
      return json({ domains: [], platforms: [] });
    }

    if (action === 'targets') {
      return json({
        years: [2026],
        baseYear: 2025,
        tiers: [],
        financial: null,
        scorecard: null,
        positioning: [],
        actual: null,
      });
    }

    if (action === 'growth') {
      return json({ reconciliation: [], sections: [] });
    }

    if (action === 'budget') {
      return json({
        sections: [],
        checks: [],
        draftReviews: [],
        versions: [],
        canSaveVersion: false,
      });
    }

    return json({ rows: [], items: [], units: [{ id: 'BU-A', name: 'Core Line', scope: 'line', aliases: [] }], sections: [] });
  };

  await page.route('**/api/planWorkbench:*', handlePlanRoute);
  await page.route('**/api/planningWorkbench:*', handlePlanRoute);
}

async function seedAccount(page, account) {
  await page.addInitScript(
    ({ token, role }) => {
      window.localStorage.setItem('NOCOBASE_TOKEN', token);
      window.localStorage.setItem('NOCOBASE_ROLE', role);
    },
    { token: account.token, role: account.role },
  );
}

test.describe('P0-R16: Shell domain return, dual-session isolation, and legacy route redirects', () => {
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

  test('1. two-session isolation, search/inbox/list open PRJ-SYN-022, name/blank/inline edit, and return preserves page/filter/scroll', async ({ browser }) => {
    const ctxAdmin = await browser.newContext();
    const ctxMember = await browser.newContext();
    const pageAdmin = await ctxAdmin.newPage();
    const pageMember = await ctxMember.newPage();

    const adminPageErrors = [];
    const adminConsoleErrors = [];
    const memberPageErrors = [];
    const memberConsoleErrors = [];

    pageAdmin.on('pageerror', (err) => adminPageErrors.push(err.message));
    pageAdmin.on('console', (msg) => {
      if (msg.type() === 'error') adminConsoleErrors.push(msg.text());
    });
    pageMember.on('pageerror', (err) => memberPageErrors.push(err.message));
    pageMember.on('console', (msg) => {
      if (msg.type() === 'error') memberConsoleErrors.push(msg.text());
    });

    try {
      const plmState = buildSyntheticProjects();
      await seedAccount(pageAdmin, spaAccounts.admin);
      await seedAccount(pageMember, spaAccounts.member);

      await installPlmRouteMocks(pageAdmin, plmState, { account: spaAccounts.admin });
      await installPlmRouteMocks(pageMember, buildSyntheticProjects(), { account: spaAccounts.member });

      await pageAdmin.route('**/api/workbenchShell:search*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            data: [
              {
                id: 'proj:PRJ-SYN-022',
                label: '合成声学项目 022',
                path: '/plm/ipd/projects/PRJ-SYN-022',
                detail: 'PRJ-SYN-022',
              },
            ],
          }),
        });
      });

      await pageAdmin.route('**/api/workbenchShell:pending*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            data: {
              count: 1,
              items: [
                {
                  id: 'pend-022',
                  label: '待审项目 PRJ-SYN-022',
                  path: '/plm/ipd/projects/PRJ-SYN-022',
                  count: 1,
                },
              ],
            },
          }),
        });
      });

      // Verify two-session isolation: Member stays in allowed domains and cannot access Admin's PLM project
      await pageMember.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' });
      await pageMember.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');
      const memberHubText = await pageMember.locator('body').innerText();
      expect(memberHubText).not.toContain('Ada Admin');
      expect(memberHubText).not.toContain('PRJ-SYN-022');

      await pageMember.goto(`${serverHandle.baseUrl}/plm/ipd/projects/PRJ-SYN-022`, { waitUntil: 'networkidle' });
      await expect(pageMember.locator('.sw-access-denied')).toBeVisible();
      expect(await pageMember.locator('[data-project-detail-page="PRJ-SYN-022"]').count()).toBe(0);

      // Admin opens PLM projects list
      await pageAdmin.goto(`${serverHandle.baseUrl}/plm/ipd/projects`, { waitUntil: 'networkidle' });
      await pageAdmin.waitForSelector('.sw-shell-root[data-sw-domain="rd"]');
      await expect(pageAdmin.locator('[data-open-proj="PRJ-SYN-001"]')).toBeVisible();
      expect(await pageAdmin.locator('text=页面加载失败').count()).toBe(0);

      // Open PRJ-SYN-022 via Shell Search
      await pageAdmin.locator('.sw-search-trigger').click();
      const searchInput = pageAdmin.locator('.sw-command-field input');
      await expect(searchInput).toBeVisible();
      await searchInput.fill('PRJ-SYN-022');
      const searchHit = pageAdmin.locator('.sw-result', { hasText: '合成声学项目 022' }).first();
      await expect(searchHit).toBeVisible();
      await searchHit.click();

      await pageAdmin.waitForSelector('[data-project-detail-page="PRJ-SYN-022"]');
      expect(new URL(pageAdmin.url()).pathname).toBe('/plm/ipd/projects/PRJ-SYN-022');
      expect(await pageAdmin.locator('text=页面加载失败').count()).toBe(0);

      // Open node detail drawer inside project detail and verify zero ErrorBoundary
      const tr1NodeBtn = pageAdmin.locator('[data-task-node="node-concept-tr1"]');
      await expect(tr1NodeBtn).toBeVisible();
      await tr1NodeBtn.click();
      await expect(pageAdmin.locator('[role="dialog"]')).toBeVisible();
      expect(await pageAdmin.locator('text=页面加载失败').count()).toBe(0);
      await pageAdmin.keyboard.press('Escape');

      // Return to project list
      await pageAdmin.locator('[data-project-back="true"]').click();
      await expect(pageAdmin.locator('[data-open-proj="PRJ-SYN-001"]')).toBeVisible();
      expect(new URL(pageAdmin.url()).pathname).toBe('/plm/ipd/projects');

      // Open the same PRJ-SYN-022 via Shell Inbox (pending)
      await pageAdmin.locator('.sw-inbox-trigger').click();
      const inboxItem = pageAdmin.locator('.sw-pending-card', { hasText: 'PRJ-SYN-022' }).first();
      await expect(inboxItem).toBeVisible();
      await inboxItem.click();

      await pageAdmin.waitForSelector('[data-project-detail-page="PRJ-SYN-022"]');
      expect(new URL(pageAdmin.url()).pathname).toBe('/plm/ipd/projects/PRJ-SYN-022');
      expect(await pageAdmin.locator('text=页面加载失败').count()).toBe(0);

      // Return to project list
      await pageAdmin.locator('[data-project-back="true"]').click();
      await expect(pageAdmin.locator('[data-open-proj="PRJ-SYN-001"]')).toBeVisible();

      // Apply list filter ("合成声学" matches 22 items -> 20 on Page 1, 2 on Page 2)
      const listSearch = pageAdmin.getByPlaceholder('项目名称、编号或负责人');
      await listSearch.fill('合成声学');
      await expect(pageAdmin.locator('[data-ledger-footer="true"]')).toContainText('共 22 个项目');

      // Go to Page 2 where PRJ-SYN-022 lives
      await pageAdmin.getByRole('button', { name: '下一页' }).click();
      await expect(pageAdmin.locator('[data-open-proj="PRJ-SYN-022"]')).toBeVisible();
      expect(await pageAdmin.locator('[data-open-proj="PRJ-SYN-001"]').count()).toBe(0);

      // Click blank/non-link cell on PRJ-SYN-022 row -> MUST stay on list, NOT open detail
      const blankCell = pageAdmin.locator('[data-stage-planned-end="PRJ-SYN-022"]');
      await expect(blankCell).toBeVisible();
      await blankCell.click();
      expect(new URL(pageAdmin.url()).pathname).toBe('/plm/ipd/projects');
      expect(await pageAdmin.locator('[data-project-detail-page="PRJ-SYN-022"]').count()).toBe(0);

      // Inline edit project name on PRJ-SYN-022 -> MUST save in-place without navigating to detail
      const editPencil = pageAdmin.locator('button.rd-inline-pencil[aria-label="编辑项目名称 合成声学项目 022"]');
      await expect(editPencil).toBeVisible();
      await editPencil.click();
      const inlineInput = pageAdmin.locator('input[aria-label="项目名称"]');
      await expect(inlineInput).toBeVisible();
      await inlineInput.fill('合成声学项目 022-已编辑');
      const updatePromise = pageAdmin.waitForResponse((res) => res.url().includes('plmWorkbench:ipdProjectUpdate') && res.status() === 200);
      await inlineInput.press('Enter');
      await updatePromise;
      await expect(pageAdmin.locator('[data-open-proj="PRJ-SYN-022"]')).toContainText('合成声学项目 022-已编辑');
      expect(new URL(pageAdmin.url()).pathname).toBe('/plm/ipd/projects');

      // Record scroll position on main content before opening detail
      const scrollBefore = await pageAdmin.evaluate(() => {
        const el = document.querySelector('main.sw-content');
        if (!el) return 0;
        if (el.scrollHeight > el.clientHeight) {
          el.scrollTop = Math.min(120, el.scrollHeight - el.clientHeight);
        }
        return el.scrollTop;
      });

      // Click project name -> opens detail page
      await pageAdmin.locator('[data-open-proj="PRJ-SYN-022"]').click();
      await pageAdmin.waitForSelector('[data-project-detail-page="PRJ-SYN-022"]');
      expect(new URL(pageAdmin.url()).pathname).toBe('/plm/ipd/projects/PRJ-SYN-022');
      await expect(pageAdmin.locator('[data-project-detail-page="PRJ-SYN-022"]')).toContainText('合成声学项目 022-已编辑');
      expect(await pageAdmin.locator('text=页面加载失败').count()).toBe(0);

      // Return to list -> preserves page (Page 2), filter ("合成声学"), and scroll position
      await pageAdmin.locator('[data-project-back="true"]').click();
      await expect(pageAdmin.locator('[data-open-proj="PRJ-SYN-022"]')).toBeVisible();
      expect(new URL(pageAdmin.url()).pathname).toBe('/plm/ipd/projects');
      await expect(listSearch).toHaveValue('合成声学');
      expect(await pageAdmin.locator('[data-open-proj="PRJ-SYN-001"]').count()).toBe(0);
      const scrollAfter = await pageAdmin.evaluate(() => document.querySelector('main.sw-content')?.scrollTop ?? 0);
      expect(Math.abs(scrollAfter - scrollBefore)).toBeLessThanOrEqual(4);

      expect(adminPageErrors).toEqual([]);
      expect(adminConsoleErrors).toEqual([]);
      expect(memberPageErrors).toEqual([]);
      expect(memberConsoleErrors).toEqual([]);
    } finally {
      await ctxAdmin.close();
      await ctxMember.close();
    }
  });

  test('2. account switch with delayed response enforces 0-frame stale data flash', async ({ page }) => {
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    const staleMarker = 'ADMIN_DELAYED_LEAK_MARKER_9912';
    const plmState = buildSyntheticProjects();
    plmState.projects[0].n = staleMarker;
    plmState.roadmap[0].n = staleMarker;

    let releaseDelayedSnapshot;
    const delayedSnapshotGate = new Promise((resolve) => {
      releaseDelayedSnapshot = resolve;
    });
    let delayedHits = 0;

    await seedAccount(page, spaAccounts.admin);
    await installPlmRouteMocks(page, plmState, {
      account: spaAccounts.admin,
      extraSnapshotHandler: async (route, req) => {
        const auth = req.headers()['authorization'] || '';
        if (auth.includes(spaAccounts.admin.token)) {
          delayedHits += 1;
          if (delayedHits >= 2) {
            await delayedSnapshotGate;
          }
        }
        return false;
      },
    });

    await page.goto(`${serverHandle.baseUrl}/plm/ipd/projects`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-open-proj="PRJ-SYN-001"]');
    await expect(page.locator('[data-open-proj="PRJ-SYN-001"]')).toContainText(staleMarker);

    // Fire an in-flight admin snapshot request that will resolve AFTER switching to Member
    await page.evaluate(() => {
      window.__DELAYED_ADMIN_FETCH__ = fetch('/api/plmWorkbench:snapshot', {
        headers: { Authorization: `Bearer ${window.localStorage.getItem('NOCOBASE_TOKEN') || ''}` },
      }).catch(() => null);
    });

    // Sign out Admin and switch credentials to Member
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

    // Attach 0-frame leak observer before navigating as Member
    await page.addInitScript((marker) => {
      window.__STALE_FLASH_LEAKS__ = [];
      const inspectDom = () => {
        const text = document.body?.innerText || '';
        if (text.includes('Ada Admin')) window.__STALE_FLASH_LEAKS__.push('Ada Admin');
        if (text.includes(marker)) window.__STALE_FLASH_LEAKS__.push(marker);
      };
      const obs = new MutationObserver(inspectDom);
      document.addEventListener('DOMContentLoaded', () => {
        inspectDom();
        obs.observe(document.documentElement, { childList: true, subtree: true });
      });
      requestAnimationFrame(inspectDom);
    }, staleMarker);

    // Release delayed admin response right as Member loads /hub
    releaseDelayedSnapshot();
    await page.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');

    const leaks = await page.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return window.__STALE_FLASH_LEAKS__ || [];
    });

    expect(leaks).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('3. cold-start legacy routes (/rd/ipd/projects, /rd/planning, /plm/planning) redirect cleanly', async ({ page }) => {
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await seedAccount(page, spaAccounts.admin);
    await installPlmRouteMocks(page, buildSyntheticProjects(), { account: spaAccounts.admin });
    await installPlanRouteMocks(page);

    // Cold-start /rd/ipd/projects -> /plm/ipd/projects
    await page.goto(`${serverHandle.baseUrl}/rd/ipd/projects`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-sw-view="rd"]');
    await expect(page.locator('[data-open-proj="PRJ-SYN-001"]')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/plm/ipd/projects');

    // Cold-start /rd/planning -> /plan
    await page.goto(`${serverHandle.baseUrl}/rd/planning`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-sw-view="planning"]');
    expect(new URL(page.url()).pathname).toBe('/plan');

    // Cold-start /plm/planning -> /plan
    await page.goto(`${serverHandle.baseUrl}/plm/planning`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-sw-view="planning"]');
    expect(new URL(page.url()).pathname).toBe('/plan');

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('4. /planning/markets/2026?tab=overview#sec1 works with both /plan and /planning basePaths without redirect loop or Markets crash', async ({ browser }) => {
    // Case 4A: planning domain uses basePath "/plan" -> redirects /planning/markets/... to /plan/markets/... preserving query & hash
    const ctxPlan = await browser.newContext();
    const pagePlan = await ctxPlan.newPage();
    const planPageErrors = [];
    const planConsoleErrors = [];
    pagePlan.on('pageerror', (err) => planPageErrors.push(err.message));
    pagePlan.on('console', (msg) => {
      if (msg.type() === 'error') planConsoleErrors.push(msg.text());
    });

    // Case 4B: planning domain uses basePath "/planning" -> stays on /planning/markets/... without redirect loop
    const ctxPlanning = await browser.newContext();
    const pagePlanning = await ctxPlanning.newPage();
    const planningPageErrors = [];
    const planningConsoleErrors = [];
    pagePlanning.on('pageerror', (err) => planningPageErrors.push(err.message));
    pagePlanning.on('console', (msg) => {
      if (msg.type() === 'error') planningConsoleErrors.push(msg.text());
    });

    try {
      await seedAccount(pagePlan, spaAccounts.admin);
      await installPlanRouteMocks(pagePlan);

      let planNavCount = 0;
      pagePlan.on('framenavigated', (frame) => {
        if (frame === pagePlan.mainFrame()) planNavCount += 1;
      });

      await pagePlan.goto(`${serverHandle.baseUrl}/planning/markets/2026?tab=overview#sec1`, {
        waitUntil: 'networkidle',
      });
      await pagePlan.waitForSelector('[data-sw-view="planning"]');
      await expect(pagePlan.locator('[data-sw-view="planning"]')).toContainText('市场总览');
      await expect(pagePlan.locator('[data-sw-view="planning"]')).toContainText('工业检测');
      await expect(pagePlan.locator('[data-sw-view="planning"]')).toContainText('新能源制造');

      const urlA = new URL(pagePlan.url());
      expect(urlA.pathname + urlA.search + urlA.hash).toBe('/plan/markets/2026?tab=overview#sec1');
      expect(planNavCount).toBeLessThanOrEqual(3);

      // Mode B: override bootstrap so planning domain has basePath "/planning"
      await seedAccount(pagePlanning, spaAccounts.admin);
      await installPlanRouteMocks(pagePlanning);
      await pagePlanning.route('**/api/workbenchShell:bootstrap*', async (route) => {
        const upstream = await route.fetch();
        const body = await upstream.json();
        if (Array.isArray(body?.data?.domains)) {
          body.data.domains = body.data.domains.map((domain) =>
            domain.id === 'planning'
              ? {
                  ...domain,
                  basePath: '/planning',
                  menus: [
                    { key: 'overview', label: 'Planning Overview', path: '/planning' },
                    { key: 'markets', label: 'Markets', path: '/planning/markets' },
                    { key: 'annual', label: 'Annual Plan', path: '/planning/annual' },
                  ],
                }
              : domain,
          );
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify(body),
        });
      });

      let planningNavCount = 0;
      pagePlanning.on('framenavigated', (frame) => {
        if (frame === pagePlanning.mainFrame()) planningNavCount += 1;
      });

      await pagePlanning.goto(`${serverHandle.baseUrl}/planning/markets/2026?tab=overview#sec1`, {
        waitUntil: 'networkidle',
      });
      await pagePlanning.waitForSelector('[data-sw-view="planning"]');
      await expect(pagePlanning.locator('[data-sw-view="planning"]')).toContainText('市场总览');
      await expect(pagePlanning.locator('[data-sw-view="planning"]')).toContainText('工业检测');
      await expect(pagePlanning.locator('[data-sw-view="planning"]')).toContainText('新能源制造');

      const urlB = new URL(pagePlanning.url());
      expect(urlB.pathname + urlB.search + urlB.hash).toBe('/planning/markets/2026?tab=overview#sec1');
      expect(planningNavCount).toBeLessThanOrEqual(2);

      expect(planPageErrors).toEqual([]);
      expect(planConsoleErrors).toEqual([]);
      expect(planningPageErrors).toEqual([]);
      expect(planningConsoleErrors).toEqual([]);
    } finally {
      await ctxPlan.close();
      await ctxPlanning.close();
    }
  });
});
