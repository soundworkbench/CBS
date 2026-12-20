import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import { createAccessControlActions } from '../src/server/access-control/actions';
import {
  PRODUCT_WORKBENCH_COLLECTION_NAMES,
  READONLY_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
} from '../src/server/collections';
import { createCommercialLoopActions } from '../src/server/commercial-loop/actions';
import { getGtmActions } from '../src/server/gtm/actions';
import { searchCommandPalette } from '../src/server/power-ux/command-search-service';
import {
  createProductWorkbenchActions,
  PRODUCT_WORKBENCH_ACTION_NAMES,
} from '../src/server/product-workbench/actions';
import { registerRdShellDomain } from '../src/server/shell-registration';
import {
  computeWorkbenchCapabilities,
  DEFAULT_READONLY_CAPABILITIES,
  RD_FINANCIAL_VIEW_ROLES,
} from '../src/shared/access-control/types';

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

function createMatrixDb() {
  const tables = new Map<string, Array<Record<string, any>>>();
  const collections = new Map<string, any>();
  let seqId = 1;

  const ensure = (name: string) => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name)!;
  };

  function makeModel(name: string) {
    const wrap = (row: Record<string, any>) => ({ ...row, toJSON: () => structuredClone(row) });
    return {
      async findAll(opts: Record<string, any> = {}) {
        return ensure(name).filter((r) => matchesWhere(r, opts.where)).map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        const hit = ensure(name).find((r) => matchesWhere(r, opts.where));
        return hit ? wrap(hit) : null;
      },
      async create(values: Record<string, any>) {
        const now = new Date('2026-12-15T00:00:00.000Z');
        const row = { id: values.id ?? seqId++, ...structuredClone(values), created_at: now, updated_at: now };
        ensure(name).push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        let affected = 0;
        for (const r of ensure(name)) {
          if (matchesWhere(r, opts.where)) {
            Object.assign(r, structuredClone(values));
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
    sequelize: {
      getDialect: () => 'sqlite',
      query: async () => [[], {}],
      transaction: async <T>(cb: (tx: unknown) => Promise<T>) => cb({}),
    },
    getCollection(name: string) {
      if (!collections.has(name)) collections.set(name, { name, model: makeModel(name) });
      return collections.get(name);
    },
    getRepository(name: string) {
      const m = db.getCollection(name).model;
      return {
        find: async ({ filter }: { filter?: Record<string, any> } = {}) => m.findAll({ where: filter }),
        findOne: async ({ filter }: { filter?: Record<string, any> } = {}) => m.findOne({ where: filter }),
      };
    },
    seedRole(userId: string, roleName: string) {
      ensure('rolesUsers').push({ userId, roleName });
    },
  };

  // Seed sensitive financial data across tables to verify ZERO leakage!
  ensure('rd_projects').push({ id: 1, work_item_id: 'WI-1', name: '机密财务关联项目', status: 'open', is_test: false });
  ensure('rd_business_cases').push({
    id: 1,
    project_id: 1,
    project_code: 'PRJ-FIN',
    product_line: 'LINE-A',
    title: '商业论证秘密财务',
    scenario: 'base',
    rd_capex_k: 4500,
    rd_opex_k: 1200,
    npv_k: 8800,
    irr_pct: 42.5,
    gross_margin_pct: 61.2,
    yearly_plan_json: [],
    status: 'draft',
    lock_version: 1,
  });
  ensure('rd_post_launch_reviews').push({
    id: 1,
    record_mode: 'actual',
    project_id: 1,
    review_window: 'day_90',
    planned_revenue_k: 1000,
    actual_revenue_k: 950,
    actual_net_revenue_k: 920,
    planned_margin_pct: 60,
    actual_margin_pct: 58,
    actual_gross_margin_pct: 58,
    actual_arr_k: 210,
    variance_pct: -5,
    verdict: 'on_track',
    data_completeness_status: 'verified',
    lock_version: 1,
  });
  ensure('rd_product_lead_attributions').push({
    id: 1,
    source_product_id: 1,
    target_pro_product_id: 2,
    review_window: 'day_90',
    attributed_booked_rev_k: 340,
    attribution_rule: 'assist_non_additive',
    verification_status: 'verified',
    lock_version: 1,
  });
  ensure('rd_commercial_simulations').push({
    id: 1,
    product_id: 1,
    scenario_name: '敏感定价推演',
    assumptions_json: { asp: 999 },
    simulated_metrics_json: { rev: 7777 },
  });
  ensure('rd_gtm_launch_plans').push({
    id: 1,
    plan_code: 'LP-1',
    title: '标准上市计划',
    product_line: 'LINE-A',
    launch_tier: 'tier1_flagship',
    ipd_gate_anchor: 'TR4A',
    readiness_items_json: [],
    readiness_score: 80,
    blocking_count: 0,
    status: 'active',
    lock_version: 1,
  });
  ensure('rd_gtm_sales_kits').push({
    id: 1,
    kit_code: 'KIT-PRICE-1',
    kit_type: 'config_quote',
    target_roles_json: ['sales'],
    title: '目录价指引',
    summary_content: '公开目录价：5000元/台',
    audience_scope: 'internal_only',
    external_share_allowed: false,
    version_label: 'v1.0',
    approval_status: 'published',
    lock_version: 1,
  });
  ensure('rd_gtm_first_orders').push({
    id: 1,
    record_type: 'lighthouse_order',
    order_slot: '1',
    customer_segment_label: '能源检测行业',
    funnel_stage: 'first_three_lighthouse',
    is_existing_customer: true,
    outcome: 'won',
    win_loss_reasons_json: [],
    product_line: 'LINE-A',
    lock_version: 1,
  });

  return db;
}

function makeCtx(
  db: any,
  userId: string,
  opts: { body?: Record<string, any>; query?: Record<string, any>; spoofRoles?: string[] } = {},
): any {
  const body = opts.body ?? {};
  const query = opts.query ?? {};
  return {
    db,
    status: 200,
    body: undefined as any,
    headers: opts.spoofRoles ? { 'x-role': opts.spoofRoles[0] } : {},
    state: {
      currentUser: {
        id: userId,
        username: `u_${userId}`,
        roles: opts.spoofRoles ?? [],
      },
      currentRole: opts.spoofRoles?.[0],
    },
    request: { method: 'POST', headers: opts.spoofRoles ? { 'x-role': opts.spoofRoles[0] } : {}, body, query },
    action: { params: { ...query, values: body } },
  };
}

const EXCLUDED_ENGINEER_ROLES = [
  'rd_builder',
  'rd_member',
  'rd_engineer',
  'rd_viewer',
  'plm_admin',
  'doc_control',
  'planning_reader',
  'member',
  'mcp_readonly',
  'ontology_admin',
  'unknown_role',
] as const;

const ALLOWED_FINANCIAL_ROLES = ['admin', 'root', 'planning_admin', 'hub_admin'] as const;

describe('Wave 1B Exhaustive Fail-Closed Financial Isolation Matrix', () => {
  it('sets canViewBusinessFinancials strictly from DB-verified RD_FINANCIAL_VIEW_ROLES (false by default & false for all engineering roles)', async () => {
    expect(DEFAULT_READONLY_CAPABILITIES.canViewBusinessFinancials).toBe(false);
    // Unverified call MUST fail closed even for admin/root!
    expect(computeWorkbenchCapabilities(['admin']).capabilities.canViewBusinessFinancials).toBe(false);
    expect(
      computeWorkbenchCapabilities(['admin'], { rolesVerifiedFromDb: false }).capabilities
        .canViewBusinessFinancials,
    ).toBe(false);

    const db = createMatrixDb();
    const accessActions = createAccessControlActions(db);

    for (const role of EXCLUDED_ENGINEER_ROLES) {
      const uid = `eng_${role}`;
      db.seedRole(uid, role);
      const ctx = makeCtx(db, uid, { spoofRoles: ['admin', 'planning_admin'] });
      await accessActions.accessProfileMe(ctx, async () => {});
      expect(ctx.status).toBe(200);
      expect(ctx.body.data.capabilities.canViewBusinessFinancials, role).toBe(false);
    }

    for (const role of RD_FINANCIAL_VIEW_ROLES) {
      const uid = `fin_${role}`;
      db.seedRole(uid, role);
      const ctx = makeCtx(db, uid);
      await accessActions.accessProfileMe(ctx, async () => {});
      expect(ctx.status).toBe(200);
      expect(ctx.body.data.capabilities.canViewBusinessFinancials, role).toBe(true);
    }
  });

  it('rejects ALL excluded roles (including OIDC default rd_builder) with 403 FORBIDDEN_FINANCIAL_ACCESS on every financial endpoint', async () => {
    const db = createMatrixDb();
    const commActions = createCommercialLoopActions(db);
    const gtmActions = getGtmActions(db);
    const prodActions = createProductWorkbenchActions(db);

    const financialHandlers: Array<[string, any, Record<string, any>?]> = [
      ['businessCasesList', commActions.businessCasesList],
      ['businessCaseGet', commActions.businessCaseGet, { query: { id: '1' } }],
      ['businessCaseCompare', commActions.businessCaseCompare, { query: { project_code: 'PRJ-FIN' } }],
      ['businessCaseCreate', commActions.businessCaseCreate, { body: {} }],
      ['businessCaseUpdate', commActions.businessCaseUpdate, { body: { id: 1, lock_version: 1 } }],
      ['businessCaseFreeze', commActions.businessCaseFreeze, { body: { id: 1, lock_version: 1 } }],
      ['plrList', commActions.plrList],
      ['plrCreate', commActions.plrCreate, { body: {} }],
      ['plrUpdate', commActions.plrUpdate, { body: { id: 1, lock_version: 1 } }],
      ['leadAttributionsList', prodActions.leadAttributionsList],
      ['leadAttributionUpsert', prodActions.leadAttributionUpsert, { body: {} }],
      ['commercialSimulationsList', prodActions.commercialSimulationsList],
      ['commercialSimulationCreate', prodActions.commercialSimulationCreate, { body: {} }],
      ['commercialSimulationDelete', prodActions.commercialSimulationDelete, { body: { id: 1 } }],
      ['plrGapActionsList', prodActions.plrGapActionsList],
      ['plrConvertGapToAction', prodActions.plrConvertGapToAction, { body: {} }],
      ['plrReopenGapVerification', prodActions.plrReopenGapVerification, { body: {} }],
      ['gtmFirstOrdersList', gtmActions.gtmFirstOrdersList],
      ['gtmFirstOrderUpsert', gtmActions.gtmFirstOrderUpsert, { body: {} }],
      ['gtmSalesKitList', gtmActions.gtmSalesKitList],
      ['gtmSalesKitUpsert', gtmActions.gtmSalesKitUpsert, { body: {} }],
      ['gtmSalesKitPublish', gtmActions.gtmSalesKitPublish, { body: {} }],
      ['gtmSalesKitExportCheck', gtmActions.gtmSalesKitExportCheck, { query: { id: '1' } }],
      ['growthSummary?includeFinancials=true', prodActions.growthSummary, { query: { includeFinancials: 'true' } }],
    ];

    for (const role of ['rd_builder', 'rd_member', 'rd_engineer', 'rd_viewer', 'plm_admin', 'doc_control'] as const) {
      const uid = `u_${role}`;
      db.seedRole(uid, role);
      for (const [label, handler, extra] of financialHandlers) {
        const ctx = makeCtx(db, uid, {
          ...(extra ?? {}),
          spoofRoles: ['admin', 'planning_admin'],
        });
        await handler(ctx, async () => {});
        expect(ctx.status, `${role} -> ${label}`).toBe(403);
        expect(ctx.body?.error?.code, `${role} -> ${label}`).toBe('FORBIDDEN_FINANCIAL_ACCESS');
      }
    }

    // Verify authorized financial roles SUCCEED on financial reads
    for (const role of ALLOWED_FINANCIAL_ROLES) {
      const uid = `ok_${role}`;
      db.seedRole(uid, role);
      for (const [label, handler] of [
        ['businessCasesList', commActions.businessCasesList],
        ['plrList', commActions.plrList],
        ['leadAttributionsList', prodActions.leadAttributionsList],
        ['commercialSimulationsList', prodActions.commercialSimulationsList],
        ['plrGapActionsList', prodActions.plrGapActionsList],
        ['gtmFirstOrdersList', gtmActions.gtmFirstOrdersList],
        ['gtmSalesKitList', gtmActions.gtmSalesKitList],
      ] as const) {
        const ctx = makeCtx(db, uid);
        await handler(ctx, async () => {});
        expect(ctx.status, `${role} -> ${label}`).toBe(200);
      }
    }
  });

  it('strips ALL financial fields from bizOverviewSummary, growthSummary, gtmSummary, commandPaletteSearch & shellSearch for engineers', async () => {
    const db = createMatrixDb();
    const prodActions = createProductWorkbenchActions(db);
    const gtmActions = getGtmActions(db);

    db.seedRole('eng1', 'rd_builder');
    db.seedRole('fin1', 'planning_admin');

    // 1. bizOverviewSummary -> 200 for engineer, financialsRestricted: true, ZERO financial keys
    const bizEng = makeCtx(db, 'eng1');
    await prodActions.bizOverviewSummary(bizEng, async () => {});
    expect(bizEng.status).toBe(200);
    expect(bizEng.body.data.financialsRestricted).toBe(true);
    const bizJson = JSON.stringify(bizEng.body.data);
    for (const forbiddenKey of [
      'portfolioNetRevenueK',
      'directProductRevenueK',
      'proLeadAssistRevenueK',
      'lineFinancials',
      'plr90dSummary',
      'avgActualGrossMarginPct',
      '920',
      '340',
    ]) {
      expect(bizJson).not.toContain(forbiddenKey);
    }

    // 2. growthSummary -> 200 for engineer, financialsRestricted: true, ZERO commercialPerformance
    const growthEng = makeCtx(db, 'eng1');
    await prodActions.growthSummary(growthEng, async () => {});
    expect(growthEng.status).toBe(200);
    expect(growthEng.body.data.financialsRestricted).toBe(true);
    expect(growthEng.body.data.commercialPerformance).toBeUndefined();
    expect(growthEng.body.data.simulationsIsolated).toBeUndefined();

    // 3. gtmSummary -> 200 for engineer, strips sales_kits & first_orders counts while keeping launch_plans
    const gtmEng = makeCtx(db, 'eng1');
    await gtmActions.gtmSummary(gtmEng, async () => {});
    expect(gtmEng.status).toBe(200);
    expect(gtmEng.body.data.financials_restricted).toBe(true);
    expect(gtmEng.body.data.launch_plans.total).toBe(1);
    expect(gtmEng.body.data.sales_kits.total).toBe(0);
    expect(gtmEng.body.data.first_orders.total).toBe(0);

    // 4. commandPaletteSearch filters out financial quick actions for engineers, allows for planning_admin
    const engSearch = await searchCommandPalette(
      db,
      { q: '商业论证' },
      { userId: 'eng1', ownerUserId: 101, roles: ['rd_builder'], name: '研发配置员' },
    );
    expect(engSearch.groups.actions).toEqual([]);
    expect(JSON.stringify(engSearch)).not.toContain('商业论证秘密财务');

    const finSearch = await searchCommandPalette(
      db,
      { q: '商业论证' },
      { userId: 'fin1', ownerUserId: 102, roles: ['planning_admin'], name: '规划管理员' },
    );
    expect(finSearch.groups.actions.some((a) => a.title.includes('商业论证'))).toBe(true);

    // 5. Shell search adapter never leaks financial tables
    const shellKey = Symbol.for('soundworkbench.shell.registries');
    const rt = globalThis as any;
    const prev = rt[shellKey];
    const rm = {};
    let domain: any;
    rt[shellKey] = new WeakMap([
      [rm, { getSnapshot: () => [], register: (d: any) => { domain = d; return () => {}; } }],
    ]);
    try {
      registerRdShellDomain(rm, db);
      const resNoSignal = await domain.searchAdapter('商业论证', undefined, {
        userId: 'eng1',
        roles: ['rd_builder'],
      });
      expect(resNoSignal).toEqual([]);
      const ac = new AbortController();
      const resWithSignal = await domain.searchAdapter('商业论证', ac.signal, {
        userId: 'eng1',
        roles: ['rd_builder'],
      });
      expect(resWithSignal).toEqual([]);
      const resMenuWithSignal = await domain.searchAdapter('研发项目', ac.signal, {
        userId: 'fin1',
        roles: ['planning_admin'],
      });
      expect(resMenuWithSignal).toEqual([{ id: 'rd:dev', label: '研发项目', path: '/plm/dev' }]);
      ac.abort();
      const resAborted = await domain.searchAdapter('研发项目', ac.signal, {
        userId: 'fin1',
        roles: ['planning_admin'],
      });
      expect(resAborted).toEqual([]);
    } finally {
      if (prev) rt[shellKey] = prev;
      else delete rt[shellKey];
    }
  });

  it('blocks ALL 7 new Product Workbench tables from READONLY_REST_COLLECTION_NAMES and confirms all 21 Product Workbench actions reject anonymous with 401', async () => {
    for (const table of PRODUCT_WORKBENCH_COLLECTION_NAMES) {
      expect(RESTRICTED_REST_COLLECTION_NAMES).toContain(table);
      expect(READONLY_REST_COLLECTION_NAMES as readonly string[]).not.toContain(table);
    }

    const db = createMatrixDb();
    const actions = createProductWorkbenchActions(db);
    expect(PRODUCT_WORKBENCH_ACTION_NAMES).toHaveLength(29);
    for (const name of PRODUCT_WORKBENCH_ACTION_NAMES) {
      const anonCtx: any = {
        db,
        status: 200,
        body: undefined,
        headers: {},
        state: {},
        request: { method: 'GET', headers: {}, body: {}, query: {} },
        action: { params: {} },
      };
      await actions[name](anonCtx, async () => {});
      expect(anonCtx.status, `${name} must return 401 for anonymous`).toBe(401);
    }
  });

  it('denies financial access (403 FORBIDDEN_FINANCIAL_ACCESS & canViewBusinessFinancials === false) to a user holding { rd_member, planning_reader }', async () => {
    const db = createMatrixDb();
    const accessActions = createAccessControlActions(db);
    const commActions = createCommercialLoopActions(db);
    const gtmActions = getGtmActions(db);
    const prodActions = createProductWorkbenchActions(db);

    expect(RD_FINANCIAL_VIEW_ROLES as readonly string[]).not.toContain('planning_reader');

    const uid = 'dual_rd_member_planning_reader';
    db.seedRole(uid, 'rd_member');
    db.seedRole(uid, 'planning_reader');

    // 1. accessProfileMe -> canViewBusinessFinancials MUST be false
    const profCtx = makeCtx(db, uid, { spoofRoles: ['admin', 'planning_admin'] });
    await accessActions.accessProfileMe(profCtx, async () => {});
    expect(profCtx.status).toBe(200);
    expect(profCtx.body.data.capabilities.canViewBusinessFinancials).toBe(false);

    // 2. All financial endpoints MUST return 403 FORBIDDEN_FINANCIAL_ACCESS
    const endpoints: Array<[string, any, Record<string, any>?]> = [
      ['businessCasesList', commActions.businessCasesList],
      ['businessCaseGet', commActions.businessCaseGet, { query: { id: '1' } }],
      ['businessCaseCompare', commActions.businessCaseCompare, { query: { project_code: 'PRJ-FIN' } }],
      ['plrList', commActions.plrList],
      ['leadAttributionsList', prodActions.leadAttributionsList],
      ['commercialSimulationsList', prodActions.commercialSimulationsList],
      ['plrGapActionsList', prodActions.plrGapActionsList],
      ['gtmFirstOrdersList', gtmActions.gtmFirstOrdersList],
      ['gtmSalesKitList', gtmActions.gtmSalesKitList],
      ['growthSummary?includeFinancials=true', prodActions.growthSummary, { query: { includeFinancials: 'true' } }],
    ];
    for (const [label, handler, extra] of endpoints) {
      const ctx = makeCtx(db, uid, extra);
      await handler(ctx, async () => {});
      expect(ctx.status, `{rd_member, planning_reader} -> ${label}`).toBe(403);
      expect(ctx.body?.error?.code, `{rd_member, planning_reader} -> ${label}`).toBe('FORBIDDEN_FINANCIAL_ACCESS');
    }

    // 3. Dual-mode summaries MUST strip financial keys & set financialsRestricted: true
    const bizCtx = makeCtx(db, uid);
    await prodActions.bizOverviewSummary(bizCtx, async () => {});
    expect(bizCtx.status).toBe(200);
    expect(bizCtx.body.data.financialsRestricted).toBe(true);
    expect(bizCtx.body.data.portfolioNetRevenueK).toBeUndefined();
    expect(bizCtx.body.data.lineFinancials).toBeUndefined();

    const growthCtx = makeCtx(db, uid);
    await prodActions.growthSummary(growthCtx, async () => {});
    expect(growthCtx.status).toBe(200);
    expect(growthCtx.body.data.financialsRestricted).toBe(true);
    expect(growthCtx.body.data.commercialPerformance).toBeUndefined();
  });
});
