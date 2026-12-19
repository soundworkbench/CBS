import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

vi.mock('@nocobase/server', () => ({
  Plugin: class MockPlugin {
    app: any;
    db: any;
    constructor(app: any) {
      this.app = app;
      this.db = app?.db;
    }
  },
}));

import { createCommercialLoopActions } from '../src/server/commercial-loop/actions';
import { getGtmActions } from '../src/server/gtm/actions';
import { listRecommendations } from '../src/server/insight-actions/recommendation-engine';
import { createIpdOpsActions } from '../src/server/ipd-ops/actions';
import { createProductWorkbenchActions } from '../src/server/product-workbench/actions';
import { registerProductWorkbenchCollections } from '../src/server/product-workbench/collections';
import { listDataGapRegistry } from '../src/server/product-workbench/data-gap-and-summary-service';
import { listProductCatalog } from '../src/server/product-workbench/product-catalog-service';
import {
  DEFAULT_READ_CACHE_MAX_ENTRIES,
  DEFAULT_READ_CACHE_TTL_MS,
  RdReadCache,
} from '../src/server/read-cache';
import { forProjectViewer, projectScope } from '../src/server/project-scope';
import { listParts } from '../src/server/plm/parts-service';
import { listIpdReviewFlows } from '../src/server/ipd-ops/reviews-service';
import { ensurePlmScaleIndexes, RD_PG_SCALE_INDEX_STATEMENTS } from '../src/server/sap-plm-service';
import { PluginRdWorkbenchServer } from '../src/server/plugin';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (v === null) {
      if (row[k] !== null && row[k] !== undefined) return false;
    } else if (Array.isArray(v)) {
      if (!v.includes(row[k])) return false;
    } else if (row[k] !== v) {
      return false;
    }
  }
  return true;
}

function createTestDb(pg?: PGlite) {
  const tables = new Map<string, Array<Record<string, any>>>();
  const collections = new Map<string, any>();
  const findAllCounts = new Map<string, number>();
  const sqlCalls: string[] = [];
  let seqId = 1;

  const ensure = (name: string) => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name)!;
  };

  function makeModel(name: string) {
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });
    return {
      async findAll(opts: Record<string, any> = {}) {
        findAllCounts.set(name, (findAllCounts.get(name) ?? 0) + 1);
        return ensure(name)
          .filter((r) => matchesWhere(r, opts.where))
          .map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        const hit = ensure(name).find((r) => matchesWhere(r, opts.where));
        return hit ? wrap(hit) : null;
      },
      async count(opts: Record<string, any> = {}) {
        return ensure(name).filter((r) => matchesWhere(r, opts.where)).length;
      },
      async create(values: Record<string, any>) {
        const now = new Date('2026-12-16T00:00:00.000Z');
        const row = {
          id: values.id ?? seqId++,
          ...structuredClone(values),
          created_at: values.created_at ?? now,
          updated_at: values.updated_at ?? now,
        };
        ensure(name).push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        let affected = 0;
        for (const row of ensure(name)) {
          if (matchesWhere(row, opts.where)) {
            Object.assign(row, structuredClone(values));
            affected += 1;
          }
        }
        return [affected];
      },
      async destroy(opts: Record<string, any> = {}) {
        const rows = ensure(name);
        const kept = rows.filter((r) => !matchesWhere(r, opts.where));
        tables.set(name, kept);
        return rows.length - kept.length;
      },
    };
  }

  const db: any = {
    tables,
    findAllCounts,
    sqlCalls,
    sequelize: {
      getDialect: () => (pg ? 'postgres' : 'sqlite'),
      query: async (sql: string, opts?: { bind?: unknown[] }) => {
        sqlCalls.push(sql);
        if (pg) {
          const res = await pg.query(sql, opts?.bind);
          return [res.rows, res];
        }
        return [[], {}];
      },
      transaction: async <T>(cb: (tx: unknown) => Promise<T>) => cb({}),
    },
    collection(def: { name: string }) {
      const col = { name: def.name, model: makeModel(def.name) };
      collections.set(def.name, col);
      return col;
    },
    getCollection(name: string) {
      if (!collections.has(name)) {
        collections.set(name, { name, model: makeModel(name) });
      }
      return collections.get(name);
    },
    getRepository(name: string) {
      const model = db.getCollection(name).model;
      return {
        find: async ({ filter }: { filter?: Record<string, any> } = {}) =>
          model.findAll({ where: filter }),
        findOne: async ({ filter }: { filter?: Record<string, any> } = {}) =>
          model.findOne({ where: filter }),
        count: async ({ filter }: { filter?: Record<string, any> } = {}) =>
          (await model.findAll({ where: filter })).length,
      };
    },
    seedRole(userId: string, roleName: string) {
      ensure('rolesUsers').push({ userId, roleName });
    },
    setRoles(userId: string, roleNames: string[]) {
      const kept = ensure('rolesUsers').filter((r) => r.userId !== userId);
      for (const roleName of roleNames) kept.push({ userId, roleName });
      tables.set('rolesUsers', kept);
    },
  };

  registerProductWorkbenchCollections(db);
  for (const name of [
    'rd_projects',
    'rd_workflow_nodes',
    'rd_business_cases',
    'rd_post_launch_reviews',
    'rd_ipd_tasks',
    'rd_ipd_issues',
    'rd_ipd_timesheets',
    'rd_rma_feedbacks',
    'rd_gtm_launch_plans',
    'rd_gtm_value_propositions',
    'rd_gtm_sales_kits',
    'rd_gtm_first_orders',
    'rd_plm_parts',
    'rd_plm_cad_files',
    'rd_plm_bom_headers',
    'rd_plm_bom_rows',
    'rd_plm_ecns',
    'rd_plm_sap_jobs',
    'rd_plm_boms',
  ]) {
    db.getCollection(name);
  }

  // Seed representative product + financial records
  ensure('rd_products').push({
    id: 1,
    product_code: 'SYN-A100',
    display_name: '合成声学测试仪 A100',
    lifecycle_kind: 'formal',
    lifecycle_stage: 'on_sale',
    planning_line_code: 'LINE-SYN',
    planning_product_id: 'plan-a100',
    primary_sap_code: 'SAP-A100',
    owner_role: '产品经理',
    lock_version: 1,
  });
  ensure('rd_projects').push({
    id: 1,
    work_item_id: 'WI-100',
    name: '合成研发项目 100',
    stage: '开发',
    status: 'open',
    is_test: false,
  });
  ensure('rd_post_launch_reviews').push({
    id: 1,
    record_mode: 'actual',
    project_id: 1,
    product_id: 1,
    review_window: 'day_90',
    planned_revenue_k: 1200,
    actual_revenue_k: 1150,
    actual_net_revenue_k: 1120,
    planned_margin_pct: 58,
    actual_margin_pct: 56,
    actual_gross_margin_pct: 56,
    actual_arr_k: 260,
    variance_pct: -4.17,
    verdict: 'on_track',
    data_completeness_status: 'verified',
    lock_version: 1,
  });
  ensure('rd_product_lead_attributions').push({
    id: 1,
    source_product_id: 1,
    target_pro_product_id: 2,
    review_window: 'day_90',
    attributed_booked_rev_k: 410,
    attribution_rule: 'assist_non_additive',
    verification_status: 'verified',
    lock_version: 1,
  });
  ensure('rd_business_cases').push({
    id: 1,
    project_id: 1,
    project_code: 'PRJ-100',
    product_line: 'LINE-SYN',
    title: '合成商业论证',
    scenario: 'base',
    rd_capex_k: 3000,
    rd_opex_k: 900,
    npv_k: 6400,
    irr_pct: 38.5,
    gross_margin_pct: 57.5,
    yearly_plan_json: [],
    status: 'draft',
    lock_version: 1,
  });
  ensure('rd_gtm_launch_plans').push({
    id: 1,
    plan_code: 'LP-SYN-1',
    title: '标准上市计划',
    product_line: 'LINE-SYN',
    launch_tier: 'tier1_flagship',
    ipd_gate_anchor: 'TR4A',
    readiness_items_json: [],
    readiness_score: 85,
    blocking_count: 0,
    status: 'active',
    lock_version: 1,
  });

  return db;
}

function makeCtx(
  db: any,
  userId: string | null,
  opts: {
    method?: string;
    query?: Record<string, any>;
    body?: Record<string, any>;
    spoofRoles?: string[];
  } = {},
): any {
  const query = opts.query ?? {};
  const body = opts.body ?? {};
  const headers = opts.spoofRoles ? { 'x-role': opts.spoofRoles[0] } : {};
  return {
    db,
    status: 200,
    body: undefined as any,
    headers,
    state: userId
      ? {
          currentUser: {
            id: userId,
            username: `u_${userId}`,
            roles: opts.spoofRoles ?? [],
          },
          currentRole: opts.spoofRoles?.[0],
        }
      : {},
    request: {
      method: opts.method ?? 'GET',
      headers,
      query,
      body,
    },
    action: {
      params: { ...query, values: body },
    },
  };
}

it.each([
  ['createdAt', 'updatedAt'],
  ['created_at', 'updated_at'],
])('projects only registered timestamps (%s, %s) in recommendation and data gap lists', async (created, updated) => {
  const db = createTestDb();
  const recommendations = db.getCollection('rd_insight_recommendations').model;
  const gaps = db.getCollection('rd_data_gap_registry').model;
  const rawAttributes = { [created]: {}, [updated]: {} };
  recommendations.rawAttributes = gaps.rawAttributes = rawAttributes;
  const findRecommendations = vi.spyOn(recommendations, 'findAll');
  const findGaps = vi.spyOn(gaps, 'findAll');

  await listRecommendations(db);
  await listDataGapRegistry(db, {
    userId: 'viewer', roles: [], rolesVerifiedFromDb: true, canViewBusinessFinancials: false, roleLabel: 'viewer',
  });

  expect(findRecommendations).toHaveBeenCalledWith(expect.objectContaining({ attributes: [created, updated] }));
  expect(findGaps).toHaveBeenCalledWith(expect.objectContaining({ attributes: [updated] }));
});

describe('Server Role- & Financial-Isolated Short-TTL Read Cache', () => {
  it.each(['plmPartImageList', 'plmPartImageServe', 'meegleWritebackStatus'])(
    'reads %s live without invalidating the product catalog',
    async (action) => {
      const db = createTestDb();
      db.seedRole('u_reader', 'admin');
      const cache = new RdReadCache();
      const read = (name: string) => {
        let calls = 0;
        const handler = cache.wrap(name, async (ctx, next) => {
          ctx.body = { data: ++calls };
          await next();
        }, db);
        return async () => {
          const ctx = makeCtx(db, 'u_reader');
          await handler(ctx, async () => {});
          return ctx.body.data;
        };
      };
      const catalog = read('productCatalogList');
      const live = read(action);
      expect(await catalog()).toBe(1);
      expect(await live()).toBe(1);
      expect(await live()).toBe(2);
      expect(await catalog()).toBe(1);
    },
  );

  it('reuses member assignments across requests and retires scoped responses on reassignment and expiry', async () => {
    const db = createTestDb();
    const cache = new RdReadCache();
    for (const id of ['member_a', 'member_b']) db.seedRole(id, 'rd_member');
    // Keep the task assigned to A even when risk ownership (project access) moves to B.
    await db.getCollection('rd_ipd_tasks').model.create({ project_id: 'WI-100', assignee_user_id: 'member_a' });
    await db.getCollection('rd_ipd_risks').model.create({ project_id: 'WI-100', owner_user_id: 'member_a' });
    const risk = db.tables.get('rd_ipd_risks')[0];
    const read = async (id: string, page = 1) => {
      const scoped = forProjectViewer(db, { userId: id, roles: ['rd_member'] });
      const ctx = makeCtx(scoped, id, { query: { page } });
      await cache.wrap('ipdTasksList', async (c) => {
        c.body = { data: [...(await projectScope(scoped)!.visible()).codes] };
      }, scoped)(ctx, async () => {});
      return ctx.body.data;
    };
    const clock = vi.spyOn(Date, 'now').mockReturnValue(100_000);
    try {
      expect(await read('member_a')).toEqual(['WI-100']);
      expect(await read('member_a')).toEqual(['WI-100']);
      expect(cache.getStats().hits).toBe(1);
      expect(await read('member_a', 2)).toEqual(['WI-100']);
      expect(db.findAllCounts.get('rd_projects')).toBe(1);
      expect(await read('member_b')).toEqual([]);
      await cache.wrap('ipdRisksUpdate', async () => {
        risk.owner_user_id = 'member_b';
      }, db)(makeCtx(db, 'member_a', { method: 'POST' }), async () => {});
      expect(await read('member_a')).toEqual([]);
      expect(await read('member_b')).toEqual(['WI-100']);
      risk.owner_user_id = 'member_a';
      clock.mockReturnValue(115_000);
      expect(await read('member_b')).toEqual([]);
      expect(await read('member_a')).toEqual(['WI-100']);
    } finally {
      clock.mockRestore();
    }
  });

  it('shares only global parts facets across pages for five minutes and invalidates on PLM writes', async () => {
    const db = createTestDb();
    const cache = new RdReadCache();
    db.sequelize.getDialect = () => 'postgres';
    let scans = 0;
    db.sequelize.query = async (sql: string) => {
      if (sql.includes('GROUP BY 1')) {
        scans++;
        return [[{ code: 'ROH', count: scans, sap_live_parts: scans, seed_parts: 0 }], {}];
      }
      return [[], {}];
    };
    const page = (page: number) => listParts(db, { page, pageSize: 1 });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(100_000);
    try {
      const [one, two] = await Promise.all([page(1), page(2)]);
      expect(scans).toBe(1);
      one.facets.productTypes.length = 0;
      expect(two.facets.productTypes[0].count).toBe(1);
      clock.mockReturnValue(399_999);
      expect((await page(3)).total).toBe(1);
      clock.mockReturnValue(400_000);
      expect((await page(1)).total).toBe(2);
      for (const action of ['syncSapPlm', 'plmCreatePart', 'plmUpdatePart', 'plmPartBulkEnrich']) {
        const previous = scans;
        await cache.wrap(action, async () => {}, db)(makeCtx(db, 'editor', { method: 'POST' }), async () => {});
        expect((await page(1)).facets.sapLiveParts).toBe(previous + 1);
      }
    } finally {
      clock.mockRestore();
    }
  });

  it('never coalesces or shares general project queries between equal-role users', async () => {
    const db = createTestDb();
    const cache = new RdReadCache();
    for (const id of ['viewer_a', 'viewer_b']) db.seedRole(id, 'rd_member');
    const handler = cache.wrap('ipdTasksList', async (ctx, next) => {
      ctx.body = { data: ctx.state.currentUser!.id };
      await next();
    }, db);
    const read = async (id: string) => {
      const ctx = makeCtx(db, id);
      await handler(ctx, async () => {});
      return ctx.body.data;
    };
    expect(await Promise.all([read('viewer_a'), read('viewer_b')])).toEqual(['viewer_a', 'viewer_b']);
    expect(await read('viewer_b')).toBe('viewer_b');
    expect(cache.getStats().hits).toBe(1);
  });

  it('uses 45s default TTL and 500 max entries, caches repeated reads, clones snapshots, and coalesces concurrent singleflight requests', async () => {
    expect(DEFAULT_READ_CACHE_TTL_MS).toBe(45_000);
    expect(DEFAULT_READ_CACHE_MAX_ENTRIES).toBe(500);

    let nowMs = 1_000_000;
    const db = createTestDb();
    db.seedRole('u_admin_1', 'admin');
    db.seedRole('u_admin_2', 'admin');

    const cache = new RdReadCache({ nowFn: () => nowMs });
    let execCount = 0;
    let releaseLeader!: () => void;
    const leaderGate = new Promise<void>((resolve) => {
      releaseLeader = resolve;
    });

    const slowRead = cache.wrap(
      'productCatalogList',
      async (ctx, next) => {
        execCount += 1;
        if (execCount === 1) {
          await leaderGate;
        }
        ctx.withoutDataWrapping = true;
        ctx.status = 200;
        ctx.body = {
          data: {
            items: [{ code: 'SYN-A100', count: execCount }],
            total: 1,
          },
        };
        await next();
      },
      db,
    );

    // 1. Concurrent identical requests coalesce via singleflight into ONE execution
    const ctxA = makeCtx(db, 'u_admin_1', { query: { q: 'SYN', lifecycle_kind: 'formal' } });
    const ctxB = makeCtx(db, 'u_admin_1', { query: { lifecycle_kind: 'formal', q: 'SYN' } });
    const pA = slowRead(ctxA, async () => {});
    const pB = slowRead(ctxB, async () => {});
    releaseLeader();
    await Promise.all([pA, pB]);

    expect(execCount).toBe(1);
    expect(ctxA.body.data.items[0].count).toBe(1);
    expect(ctxB.body.data.items[0].count).toBe(1);
    expect(cache.getStats().coalescedHits).toBe(1);

    // 2. Snapshot isolation: mutating caller response NEVER corrupts cached payload
    ctxA.body.data.items.push({ code: 'MUTATED', count: 999 });
    const ctxC = makeCtx(db, 'u_admin_1', { query: { q: 'SYN', lifecycle_kind: 'formal' } });
    await slowRead(ctxC, async () => {});
    expect(execCount).toBe(1);
    expect(ctxC.body.data.items).toHaveLength(1);
    expect(ctxC.body.data.items[0].code).toBe('SYN-A100');
    expect(cache.getStats().hits).toBe(1);

    // 3. TTL expiry after 45s forces a fresh execution
    nowMs += DEFAULT_READ_CACHE_TTL_MS + 1;
    const ctxD = makeCtx(db, 'u_admin_1', { query: { q: 'SYN', lifecycle_kind: 'formal' } });
    await slowRead(ctxD, async () => {});
    expect(execCount).toBe(2);
    expect(ctxD.body.data.items[0].count).toBe(2);
    const other = makeCtx(db, 'u_admin_2', { query: { q: 'SYN', lifecycle_kind: 'formal' } });
    await slowRead(other, async () => {});
    expect(execCount).toBe(3);
  });

  it('enforces bounded LRU eviction when maxEntries is exceeded', async () => {
    let nowMs = 5_000_000;
    const db = createTestDb();
    db.seedRole('u_lru', 'rd_member');
    const cache = new RdReadCache({ maxEntries: 2, ttlMs: 45_000, nowFn: () => nowMs });
    let execCount = 0;

    const handler = cache.wrap(
      'productDetailGet',
      async (ctx, next) => {
        execCount += 1;
        ctx.withoutDataWrapping = true;
        ctx.status = 200;
        ctx.body = { data: { code: ctx.request.query.product_code, run: execCount } };
        await next();
      },
      db,
    );

    // Warm A then B
    await handler(makeCtx(db, 'u_lru', { query: { product_code: 'A' } }), async () => {});
    await handler(makeCtx(db, 'u_lru', { query: { product_code: 'B' } }), async () => {});
    expect(execCount).toBe(2);

    // Touch A so B becomes least recently used
    await handler(makeCtx(db, 'u_lru', { query: { product_code: 'A' } }), async () => {});
    expect(execCount).toBe(2);

    // Insert C -> evicts B, keeps A
    await handler(makeCtx(db, 'u_lru', { query: { product_code: 'C' } }), async () => {});
    expect(execCount).toBe(3);
    expect(cache.getStats().size).toBe(2);

    // A is still cached; B must recompute
    await handler(makeCtx(db, 'u_lru', { query: { product_code: 'A' } }), async () => {});
    expect(execCount).toBe(3);
    await handler(makeCtx(db, 'u_lru', { query: { product_code: 'B' } }), async () => {});
    expect(execCount).toBe(4);
  });

  it('STRICT CROSS-ROLE ISOLATION: admin warming bizOverviewSummary/growthSummary/productDetailGet/plrList NEVER leaks financial fields or bypasses 403 for {rd_member, planning_reader} or rd_builder', async () => {
    const db = createTestDb();
    db.seedRole('u_admin', 'admin');
    db.seedRole('u_dual', 'rd_member');
    db.seedRole('u_dual', 'planning_reader');
    db.seedRole('u_builder', 'rd_builder');

    const cache = new RdReadCache();
    const prodActions = cache.wrapActions(createProductWorkbenchActions(db), db);
    const commActions = cache.wrapActions(createCommercialLoopActions(db), db);
    const gtmActions = cache.wrapActions(getGtmActions(db), db);

    // 1. Admin warms all sensitive financial & dual-mode endpoints
    const adminBiz = makeCtx(db, 'u_admin');
    await prodActions.bizOverviewSummary(adminBiz, async () => {});
    expect(adminBiz.status).toBe(200);
    expect(adminBiz.body.data.financialsRestricted).toBe(false);
    expect(adminBiz.body.data.portfolioNetRevenueK).toBe(1120);
    expect(adminBiz.body.data.proLeadAssistRevenueK).toBe(410);

    const adminGrowth = makeCtx(db, 'u_admin');
    await prodActions.growthSummary(adminGrowth, async () => {});
    expect(adminGrowth.status).toBe(200);
    expect(adminGrowth.body.data.financialsRestricted).toBe(false);
    expect(adminGrowth.body.data.commercialPerformance.directProductRevenueK).toBe(1120);

    const adminGrowthFin = makeCtx(db, 'u_admin', { query: { includeFinancials: 'true' } });
    await prodActions.growthSummary(adminGrowthFin, async () => {});
    expect(adminGrowthFin.status).toBe(200);

    const adminDetail = makeCtx(db, 'u_admin', { query: { product_code: 'SYN-A100' } });
    await prodActions.productDetailGet(adminDetail, async () => {});
    expect(adminDetail.status).toBe(200);
    expect(adminDetail.body.data.financialsRestricted).toBe(false);

    const adminPlr = makeCtx(db, 'u_admin');
    await commActions.plrList(adminPlr, async () => {});
    expect(adminPlr.status).toBe(200);
    expect(adminPlr.body.data.items).toHaveLength(1);

    const adminBizCases = makeCtx(db, 'u_admin');
    await commActions.businessCasesList(adminBizCases, async () => {});
    expect(adminBizCases.status).toBe(200);

    const adminGtm = makeCtx(db, 'u_admin');
    await gtmActions.gtmSummary(adminGtm, async () => {});
    expect(adminGtm.status).toBe(200);
    expect(adminGtm.body.data.financials_restricted).toBe(false);

    // 2. { rd_member, planning_reader } AND rd_builder (even with spoofed X-Role: admin)
    //    MUST NOT see ANY financial data and MUST still receive 403 on financial endpoints!
    for (const nonFinUser of ['u_dual', 'u_builder'] as const) {
      const bizCtx = makeCtx(db, nonFinUser, { spoofRoles: ['admin', 'planning_admin'] });
      await prodActions.bizOverviewSummary(bizCtx, async () => {});
      expect(bizCtx.status).toBe(200);
      expect(bizCtx.body.data.financialsRestricted).toBe(true);
      const bizJson = JSON.stringify(bizCtx.body.data);
      expect(bizJson).not.toContain('portfolioNetRevenueK');
      expect(bizJson).not.toContain('proLeadAssistRevenueK');
      expect(bizJson).not.toContain('1120');
      expect(bizJson).not.toContain('410');

      const growthCtx = makeCtx(db, nonFinUser, { spoofRoles: ['admin'] });
      await prodActions.growthSummary(growthCtx, async () => {});
      expect(growthCtx.status).toBe(200);
      expect(growthCtx.body.data.financialsRestricted).toBe(true);
      expect(growthCtx.body.data.commercialPerformance).toBeUndefined();

      const growthFinCtx = makeCtx(db, nonFinUser, {
        query: { includeFinancials: 'true' },
        spoofRoles: ['admin'],
      });
      await prodActions.growthSummary(growthFinCtx, async () => {});
      expect(growthFinCtx.status).toBe(403);
      expect(growthFinCtx.body?.error?.code).toBe('FORBIDDEN_FINANCIAL_ACCESS');

      const detailCtx = makeCtx(db, nonFinUser, {
        query: { product_code: 'SYN-A100' },
        spoofRoles: ['admin'],
      });
      await prodActions.productDetailGet(detailCtx, async () => {});
      expect(detailCtx.status).toBe(200);
      expect(detailCtx.body.data.financialsRestricted).toBe(true);

      const plrCtx = makeCtx(db, nonFinUser, { spoofRoles: ['admin'] });
      await commActions.plrList(plrCtx, async () => {});
      expect(plrCtx.status).toBe(403);
      expect(plrCtx.body?.error?.code).toBe('FORBIDDEN_FINANCIAL_ACCESS');

      const bcCtx = makeCtx(db, nonFinUser, { spoofRoles: ['admin'] });
      await commActions.businessCasesList(bcCtx, async () => {});
      expect(bcCtx.status).toBe(403);
      expect(bcCtx.body?.error?.code).toBe('FORBIDDEN_FINANCIAL_ACCESS');

      const gtmCtx = makeCtx(db, nonFinUser, { spoofRoles: ['admin'] });
      await gtmActions.gtmSummary(gtmCtx, async () => {});
      expect(gtmCtx.status).toBe(200);
      expect(gtmCtx.body.data.financials_restricted).toBe(true);
    }

    // 3. Role revocation in DB takes effect IMMEDIATELY without waiting for TTL!
    db.setRoles('u_admin', ['rd_member']);
    const revokedPlr = makeCtx(db, 'u_admin', { spoofRoles: ['admin'] });
    await commActions.plrList(revokedPlr, async () => {});
    expect(revokedPlr.status).toBe(403);
    expect(revokedPlr.body?.error?.code).toBe('FORBIDDEN_FINANCIAL_ACCESS');

    const revokedBiz = makeCtx(db, 'u_admin', { spoofRoles: ['admin'] });
    await prodActions.bizOverviewSummary(revokedBiz, async () => {});
    expect(revokedBiz.status).toBe(200);
    expect(revokedBiz.body.data.financialsRestricted).toBe(true);
    expect(revokedBiz.body.data.portfolioNetRevenueK).toBeUndefined();
  });

  it('isolates user-scoped actions (ipdTimesheetList, ipdTasksList?mine=true) by userId even for identical roles', async () => {
    const db = createTestDb();
    db.seedRole('user_1', 'rd_member');
    db.seedRole('user_2', 'rd_member');
    await db.getCollection('rd_ipd_timesheets').model.create({
      entry_date: '2026-12-15',
      project_id: 'WI-100',
      project_name: '合成项目',
      department: '软件研发',
      work_type: 'design',
      category: 'normal',
      hours: 8,
      onsite_type: 'none',
      transit_hours: 0,
      total_hours: 8,
      summary: '用户1专属工时',
      submitted_by_user_id: 'user_1',
    });
    await db.getCollection('rd_ipd_timesheets').model.create({
      entry_date: '2026-12-15',
      project_id: 'WI-100',
      project_name: '合成项目',
      department: '软件研发',
      work_type: 'design',
      category: 'normal',
      hours: 4,
      onsite_type: 'none',
      transit_hours: 0,
      total_hours: 4,
      summary: '用户2专属工时',
      submitted_by_user_id: 'user_2',
    });

    const cache = new RdReadCache();
    const ipdOps = cache.wrapActions(createIpdOpsActions(db), db);

    const ctx1 = makeCtx(db, 'user_1');
    await ipdOps.ipdTimesheetList(ctx1, async () => {});
    expect(ctx1.status).toBe(200);
    expect(ctx1.body.data.totalHours).toBe(8);
    expect(ctx1.body.data.items).toHaveLength(1);
    expect(ctx1.body.data.items[0].submittedByUserId).toBe('user_1');

    const ctx2 = makeCtx(db, 'user_2');
    await ipdOps.ipdTimesheetList(ctx2, async () => {});
    expect(ctx2.status).toBe(200);
    expect(ctx2.body.data.totalHours).toBe(4);
    expect(ctx2.body.data.items).toHaveLength(1);
    expect(ctx2.body.data.items[0].submittedByUserId).toBe('user_2');
  });

  it('invalidates affected namespaces immediately on mutations and supports refresh=1 / forceRefresh=1 cache bypass', async () => {
    const db = createTestDb();
    db.seedRole('u_pm', 'planning_admin');

    const cache = new RdReadCache();
    const prodActions = cache.wrapActions(createProductWorkbenchActions(db), db);

    // 1. Warm productCatalogList & bizOverviewSummary
    const cat1 = makeCtx(db, 'u_pm');
    await prodActions.productCatalogList(cat1, async () => {});
    expect(cat1.status).toBe(200);
    expect(cat1.body.data.total).toBe(1);
    const readsAfterWarm = db.findAllCounts.get('rd_products') ?? 0;

    // Repeated call hits cache (zero extra rd_products DB scan!)
    const cat2 = makeCtx(db, 'u_pm');
    await prodActions.productCatalogList(cat2, async () => {});
    expect(cat2.status).toBe(200);
    expect(db.findAllCounts.get('rd_products')).toBe(readsAfterWarm);

    // Warm bizOverviewSummary too
    const biz1 = makeCtx(db, 'u_pm');
    await prodActions.bizOverviewSummary(biz1, async () => {});
    expect(biz1.body.data.productPortfolio.governedCardsCount).toBe(1);

    // 2. Mutation (`productCreate`) invalidates `products` + `overview` immediately
    const createCtx = makeCtx(db, 'u_pm', {
      method: 'POST',
      body: {
        product_code: 'SYN-B200',
        display_name: '合成候选原型 B200',
        lifecycle_kind: 'candidate',
        lifecycle_stage: 'planning',
      },
    });
    await prodActions.productCreate(createCtx, async () => {});
    expect(createCtx.status).toBe(201);

    const cat3 = makeCtx(db, 'u_pm');
    await prodActions.productCatalogList(cat3, async () => {});
    expect(cat3.body.data.total).toBe(2);

    const biz2 = makeCtx(db, 'u_pm');
    await prodActions.bizOverviewSummary(biz2, async () => {});
    expect(biz2.body.data.productPortfolio.governedCardsCount).toBe(2);

    // 3. Direct DB update (simulating external change) + explicit refresh=1 / forceRefresh=1 bypasses and refreshes cache
    await db.getCollection('rd_products').model.create({
      product_code: 'SYN-C300',
      display_name: '外部同步型号 C300',
      lifecycle_kind: 'candidate',
      lifecycle_stage: 'planning',
      owner_role: '产品经理',
      lock_version: 1,
    });

    // Without refresh=1, still sees cached total=2
    const catCached = makeCtx(db, 'u_pm');
    await prodActions.productCatalogList(catCached, async () => {});
    expect(catCached.body.data.total).toBe(2);

    // With refresh=1 -> bypasses cache and updates entry to total=3
    const catRefreshed = makeCtx(db, 'u_pm', { query: { refresh: '1' } });
    await prodActions.productCatalogList(catRefreshed, async () => {});
    expect(catRefreshed.body.data.total).toBe(3);

    // Subsequent normal request now serves the refreshed total=3 from cache!
    const readsAfterRefresh = db.findAllCounts.get('rd_products') ?? 0;
    const catPostRefresh = makeCtx(db, 'u_pm');
    await prodActions.productCatalogList(catPostRefresh, async () => {});
    expect(catPostRefresh.body.data.total).toBe(3);
    expect(db.findAllCounts.get('rd_products')).toBe(readsAfterRefresh);

    // forceRefresh=1 also bypasses cache
    const bizForceRefresh = makeCtx(db, 'u_pm', { query: { forceRefresh: '1' } });
    await prodActions.bizOverviewSummary(bizForceRefresh, async () => {});
    expect(bizForceRefresh.body.data.productPortfolio.governedCardsCount).toBe(3);
  });

  it('prevents stale in-flight read started before a write from repopulating cache after invalidation', async () => {
    const db = createTestDb();
    db.seedRole('u_race', 'admin');
    const cache = new RdReadCache();

    let version = 1;
    let markReadEntered!: () => void;
    const readEntered = new Promise<void>((resolve) => {
      markReadEntered = resolve;
    });
    let releaseRead!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });

    const readAction = cache.wrap(
      'productCatalogList',
      async (ctx, next) => {
        const snapshotVersion = version;
        if (snapshotVersion === 1) {
          markReadEntered();
          await gate;
        }
        ctx.withoutDataWrapping = true;
        ctx.status = 200;
        ctx.body = { data: { version: snapshotVersion } };
        await next();
      },
      db,
    );
    const writeAction = cache.wrap(
      'productUpdate',
      async (ctx, next) => {
        version = 2;
        ctx.withoutDataWrapping = true;
        ctx.status = 200;
        ctx.body = { data: { ok: true } };
        await next();
      },
      db,
    );

    const r1 = makeCtx(db, 'u_race');
    const readPromise = readAction(r1, async () => {});
    // Wait until read v1 is actively in flight inside handler before executing write
    await readEntered;
    await writeAction(makeCtx(db, 'u_race', { method: 'POST' }), async () => {});
    releaseRead();
    await readPromise;
    expect(r1.body.data.version).toBe(1);

    // Next read MUST NOT get stale v1 from cache; it must compute fresh v2!
    const r2 = makeCtx(db, 'u_race');
    await readAction(r2, async () => {});
    expect(r2.body.data.version).toBe(2);
  });

  it('avoids scanning planning.base_sync_records in listProductCatalog and wires readCache end-to-end in PluginRdWorkbenchServer', async () => {
    const pg = new PGlite();
    try {
      await pg.exec(`
        CREATE TABLE public.ont_entities (
          entity_id TEXT PRIMARY KEY,
          entity_type TEXT NOT NULL,
          canonical_code TEXT NOT NULL,
          display_name TEXT NOT NULL,
          owner_line TEXT,
          status TEXT,
          attrs_json JSONB,
          expired_at TIMESTAMPTZ
        );
        CREATE TABLE public.ont_entity_relations (
          from_entity_id TEXT NOT NULL,
          to_entity_id TEXT NOT NULL,
          relation_type TEXT NOT NULL,
          expired_at TIMESTAMPTZ
        );
        CREATE SCHEMA planning;
        CREATE TABLE planning.base_sync_records (
          table_id TEXT NOT NULL,
          record_id TEXT NOT NULL,
          fields JSONB NOT NULL
        );
        INSERT INTO public.ont_entities (entity_id, entity_type, canonical_code, display_name, status, attrs_json)
        VALUES
          ('ent_line_1', 'product_line', 'LINE-1', '测试产线', 'active', '{}'::jsonb),
          ('ent_model_1', 'product_model', 'SYN-ONT-1', '本体合成仪 1', 'active', '{"sap_code":"SAP-ONT-1"}'::jsonb);
        INSERT INTO public.ont_entity_relations (from_entity_id, to_entity_id, relation_type)
        VALUES ('ent_model_1', 'ent_line_1', 'BELONGS_TO_LINE');
        INSERT INTO planning.base_sync_records (table_id, record_id, fields)
        VALUES ('t1', 'r1', '{"net_revenue_k":9999}');
      `);

      const db = createTestDb(pg);
      db.seedRole('u_fin', 'admin');
      db.seedRole('u_eng', 'rd_member');
      db.seedRole('u_eng', 'planning_reader');

      // 1. listProductCatalog never queries planning.base_sync_records even for admin
      const cat = await listProductCatalog(db, {
        userId: 'u_fin',
        roles: ['admin'],
        rolesVerifiedFromDb: true,
        canViewBusinessFinancials: true,
        roleLabel: 'admin',
      });
      expect(cat.items.some((i) => i.product_code === 'SYN-ONT-1')).toBe(true);
      expect(db.sqlCalls.some((sql: string) => sql.includes('base_sync_records'))).toBe(false);

      // 2. End-to-end PluginRdWorkbenchServer wires readCache + strict cross-role isolation + invalidation
      let registeredActions: Record<string, any> = {};
      const app: any = {
        db,
        log: { info: () => {}, warn: () => {} },
        resourcer: {
          define: ({ actions }: any) => {
            registeredActions = actions;
          },
        },
        acl: { allow: () => {} },
      };
      const plugin = new PluginRdWorkbenchServer(app, {} as any);
      await plugin.load();

      const finBiz1 = makeCtx(db, 'u_fin');
      await registeredActions.bizOverviewSummary(finBiz1, async () => {});
      expect(finBiz1.status).toBe(200);
      expect(finBiz1.body.data.portfolioNetRevenueK).toBe(1120);

      const sqlCountAfterFinWarm = db.sqlCalls.length;
      const finBiz2 = makeCtx(db, 'u_fin');
      await registeredActions.bizOverviewSummary(finBiz2, async () => {});
      expect(finBiz2.status).toBe(200);
      expect(finBiz2.body.data.portfolioNetRevenueK).toBe(1120);
      // Cache hit ran ZERO ontology/PG queries
      expect(db.sqlCalls.length).toBe(sqlCountAfterFinWarm);

      // {rd_member, planning_reader} NEVER receives admin's cached financial summary
      const engBiz = makeCtx(db, 'u_eng', { spoofRoles: ['admin'] });
      await registeredActions.bizOverviewSummary(engBiz, async () => {});
      expect(engBiz.status).toBe(200);
      expect(engBiz.body.data.financialsRestricted).toBe(true);
      expect(engBiz.body.data.portfolioNetRevenueK).toBeUndefined();

      // 3. New PG16 scale indexes run idempotently on PGlite without errors
      await pg.exec(`
        CREATE TABLE rd_plm_parts (sap_code TEXT, product_type TEXT, data_source TEXT, has_bom BOOLEAN);
        CREATE TABLE rd_plm_bom_headers (material TEXT, plant TEXT, data_source TEXT, product_type TEXT, item_count INT);
        CREATE TABLE rd_plm_bom_rows (bom_key TEXT, parent_material TEXT, child_material TEXT);
        CREATE TABLE rd_plm_bom_baselines (material TEXT);
        CREATE TABLE rd_plm_files (id INT, uploaded_at TIMESTAMPTZ, file_id TEXT, sap_code TEXT, lifecycle TEXT, version TEXT);
        CREATE TABLE rd_plm_quality_issues (material TEXT, status TEXT);
        CREATE TABLE rd_plm_compliance_certs (material TEXT, expires_at TEXT);
        CREATE TABLE rd_plm_requirements (record_type TEXT, material TEXT);
        CREATE TABLE rd_plm_file_markups (file_id TEXT, sap_code TEXT);
        CREATE TABLE rd_plm_ecns (id INT);
        CREATE TABLE rd_projects (work_item_id TEXT);
        CREATE TABLE rd_workflow_nodes (project_work_item_id TEXT, node_type TEXT, stage_key TEXT,
          node_key TEXT, archived BOOLEAN);
        INSERT INTO rd_workflow_nodes VALUES ('A','gate','dev','old',true), ('A','gate','dev','current',false),
          ('A','gate','dev','legacy',null);
        CREATE TABLE rd_insight_recommendations (status TEXT, priority TEXT, updated_at TIMESTAMPTZ);
        CREATE TABLE rd_ipd_timesheets (submitted_by_user_id TEXT, entry_date TEXT);
        CREATE TABLE rd_ipd_tasks (project_id TEXT, status TEXT, "updatedAt" TIMESTAMPTZ);
        CREATE TABLE rd_ipd_issues (project_id TEXT, status TEXT, "updatedAt" TIMESTAMPTZ);
        CREATE TABLE rd_rma_feedbacks (id INT);
      `);
      const warn = vi.fn();
      await ensurePlmScaleIndexes(db, { warn });
      await ensurePlmScaleIndexes(db, { warn });
      expect(warn.mock.calls).toEqual([]);
      const names = RD_PG_SCALE_INDEX_STATEMENTS.map(sql => {
        const name = /^CREATE INDEX IF NOT EXISTS (\w+) ON /.exec(sql)![1];
        expect(Buffer.byteLength(name)).toBeLessThanOrEqual(55);
        return name;
      });
      expect(new Set(names).size).toBe(7 + 8);
      const indexes = await pg.query<{ indexname: string }>('SELECT indexname FROM pg_indexes');
      expect(indexes.rows.map(row => row.indexname)).toEqual(expect.arrayContaining(names));
      const activeDb = createTestDb(pg);
      activeDb.sequelize.literal = (sql: string) => sql;
      const nodeModel = activeDb.getCollection('rd_workflow_nodes').model;
      nodeModel.findAll = vi.fn(async (opts: any) => {
        expect(opts.raw).toBe(true);
        expect(opts.attributes).not.toContain('raw_json');
        const predicate = opts.where[Symbol.for('and')];
        expect(predicate).toBe('archived IS NOT TRUE');
        return (await pg.query('SELECT * FROM rd_workflow_nodes WHERE ' + predicate)).rows;
      });
      const flows = await listIpdReviewFlows(activeDb);
      expect(flows.items.map(row => row.nodeKey).sort()).toEqual(['current', 'legacy']);
      const idxCheck = await pg.query(
        `SELECT indexname FROM pg_indexes WHERE indexname IN (
          'idx_rd_plm_bom_headers_src_type',
          'idx_rd_wf_nodes_proj_type',
          'idx_rd_ipd_ts_user_date',
          'idx_rd_ipd_tasks_proj_status',
          'idx_rd_ipd_issues_proj_status'
        )`,
      );
      expect(idxCheck.rows).toHaveLength(5);

      // 4. dataGapRegistryList uses batched unnest + UNION ALL probes on PG16 (2 queries, NOT N+1) and caches repeat hits
      const sqlBeforeGap = db.sqlCalls.length;
      const gap1 = makeCtx(db, 'u_fin');
      await registeredActions.dataGapRegistryList(gap1, async () => {});
      expect(gap1.status).toBe(200);
      const gapSql = db.sqlCalls.slice(sqlBeforeGap);
      expect(gapSql.some((s: string) => s.includes('unnest($1::text[])'))).toBe(true);
      expect(gapSql.some((s: string) => s.includes('UNION ALL'))).toBe(true);
      expect(gapSql.length).toBeLessThanOrEqual(3);

      const sqlAfterGapWarm = db.sqlCalls.length;
      const gap2 = makeCtx(db, 'u_fin');
      await registeredActions.dataGapRegistryList(gap2, async () => {});
      expect(gap2.status).toBe(200);
      expect(db.sqlCalls.length).toBe(sqlAfterGapWarm);

      // 5. snapshot stays warm across page switches to bizOverviewSummary/productCatalogList/dataGapRegistryList
      const snap1 = makeCtx(db, 'u_fin', { query: { view: 'projects' } });
      await registeredActions.snapshot(snap1, async () => {});
      expect(snap1.status).toBe(200);

      // Switch across other read-only pages -> MUST NOT wipe snapshot cache!
      await registeredActions.bizOverviewSummary(makeCtx(db, 'u_fin'), async () => {});
      await registeredActions.productCatalogList(makeCtx(db, 'u_fin'), async () => {});
      await registeredActions.dataGapRegistryList(makeCtx(db, 'u_fin'), async () => {});

      const projReadsBeforeSnap2 = db.findAllCounts.get('rd_projects') ?? 0;
      const snap2 = makeCtx(db, 'u_fin', { query: { view: 'projects' } });
      await registeredActions.snapshot(snap2, async () => {});
      expect(snap2.status).toBe(200);
      expect(db.findAllCounts.get('rd_projects') ?? 0).toBe(projReadsBeforeSnap2);

      // Explicit refresh=1 on snapshot bypasses cache
      const snapRefresh = makeCtx(db, 'u_fin', { query: { view: 'projects', refresh: '1' } });
      await registeredActions.snapshot(snapRefresh, async () => {});
      expect(snapRefresh.status).toBe(200);
      expect(db.findAllCounts.get('rd_projects') ?? 0).toBeGreaterThan(projReadsBeforeSnap2);
    } finally {
      await pg.close();
    }
  });
});
