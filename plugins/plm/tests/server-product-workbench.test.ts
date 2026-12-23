import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import { ensureCommercialLoopTables } from '../src/server/commercial-loop/ddl';
import { createCommercialLoopActions } from '../src/server/commercial-loop/actions';
import { getBomLinkedDocsBatch } from '../src/server/plm/bom-linked-docs-service';
import { createProductWorkbenchActions } from '../src/server/product-workbench/actions';
import {
  PRODUCT_WORKBENCH_COLLECTION_NAMES,
  PRODUCT_WORKBENCH_COLLECTIONS,
  PRODUCT_WORKBENCH_RESTRICTED_REST_COLLECTION_NAMES,
  registerProductWorkbenchCollections,
} from '../src/server/product-workbench/collections';
import {
  ensureProductWorkbenchTables,
  PRODUCT_WORKBENCH_INDEX_NAMES,
} from '../src/server/product-workbench/ddl';
import { readAuthoritativePlanningOntology } from '../src/server/product-workbench/planning-ontology-reader';
import { registerRdShellDomain } from '../src/server/shell-registration';
import { getWorkboxSummary } from '../src/server/workbox/workbox-service';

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

function createInMemoryWorkbenchDb(pg?: PGlite) {
  const tables = new Map<string, Array<Record<string, any>>>();
  const collections = new Map<string, any>();
  let seqId = 1;

  function ensureTable(name: string): Array<Record<string, any>> {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name)!;
  }

  function makeModel(name: string) {
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });
    return {
      async findAll(opts: Record<string, any> = {}) {
        return ensureTable(name).filter((r) => matchesWhere(r, opts.where)).map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        const found = ensureTable(name).find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        const now = new Date('2026-12-15T00:00:00.000Z');
        const row: Record<string, any> = {
          id: values.id ?? seqId++,
          ...structuredClone(values),
          created_at: values.created_at ?? now,
          updated_at: values.updated_at ?? now,
        };
        if (name === 'rd_products' && ensureTable(name).some((r) => r.product_code === row.product_code)) {
          const err: any = new Error('duplicate product_code');
          err.code = '23505';
          throw err;
        }
        if (name === 'rd_metric_gap_actions' && ensureTable(name).some((r) => r.idempotency_key === row.idempotency_key)) {
          const err: any = new Error('duplicate idempotency_key');
          err.code = '23505';
          throw err;
        }
        ensureTable(name).push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        let affected = 0;
        for (const row of ensureTable(name)) {
          if (matchesWhere(row, opts.where)) {
            Object.assign(row, structuredClone(values));
            affected += 1;
          }
        }
        return [affected];
      },
      async destroy(opts: Record<string, any> = {}) {
        const rows = ensureTable(name);
        const kept = rows.filter((r) => !matchesWhere(r, opts.where));
        const removed = rows.length - kept.length;
        tables.set(name, kept);
        return removed;
      },
    };
  }

  const queryCalls: string[] = [];
  const db: any = {
    tables,
    queryCalls,
    sequelize: {
      getDialect: () => (pg ? 'postgres' : 'sqlite'),
      query: async (sql: string, opts?: { bind?: unknown[] }) => {
        queryCalls.push(sql);
        if (pg) {
          const res = await pg.query(sql, opts?.bind);
          return [res.rows, res];
        }
        return [[], {}];
      },
      transaction: async <T>(cb: (tx: unknown) => Promise<T>) => cb({ txId: Date.now() }),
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
        find: async ({ filter }: { filter?: Record<string, any> } = {}) => model.findAll({ where: filter }),
        findOne: async ({ filter }: { filter?: Record<string, any> } = {}) => model.findOne({ where: filter }),
        count: async ({ filter }: { filter?: Record<string, any> } = {}) =>
          (await model.findAll({ where: filter })).length,
      };
    },
    seedRole(userId: string | number, roleName: string) {
      ensureTable('rolesUsers').push({ userId: String(userId), roleName });
    },
  };

  registerProductWorkbenchCollections(db);
  for (const name of [
    'rd_projects',
    'rd_business_cases',
    'rd_post_launch_reviews',
    'rd_ipd_requirements',
    'rd_ipd_tasks',
    'rd_ipd_issues',
    'rd_workflow_nodes',
    'rd_node_deliverables',
    'rd_plm_files',
    'rd_plm_drawing_packages',
    'rd_plm_package_signoffs',
    'rd_plm_ecrs',
    'rd_plm_ecns',
    'rd_plm_ex_guard_locks',
    'rd_approval_delegations',
    'rd_workbox_audit_logs',
    'rd_gtm_launch_plans',
    'rd_gtm_value_propositions',
    'rd_gtm_sales_kits',
    'rd_gtm_first_orders',
    'rd_rma_feedbacks',
    'rd_insight_recommendations',
  ]) {
    db.getCollection(name);
  }
  return db;
}

function makeCtx(
  db: any,
  userId: string | null,
  body: Record<string, any> = {},
  query: Record<string, any> = {},
): any {
  return {
    db,
    status: 200,
    body: undefined as any,
    headers: {},
    state: userId ? { currentUser: { id: userId, username: `u_${userId}` } } : {},
    request: { method: 'POST', headers: {}, body, query },
    action: { params: { ...query, values: body } },
  };
}

describe('Wave 1B Product Workbench: PG16 Idempotent DDL & Read-Through Identity', () => {
  it('bootstraps all 7 new tables + commercial-loop additive columns idempotently on PGlite PG16 with <=60B indexes', async () => {
    for (const idx of PRODUCT_WORKBENCH_INDEX_NAMES) {
      expect(Buffer.byteLength(idx, 'utf8')).toBeLessThanOrEqual(60);
    }
    expect(PRODUCT_WORKBENCH_COLLECTION_NAMES).toHaveLength(7);
    expect(PRODUCT_WORKBENCH_COLLECTIONS).toHaveLength(7);
    expect(PRODUCT_WORKBENCH_RESTRICTED_REST_COLLECTION_NAMES).toEqual(
      PRODUCT_WORKBENCH_COLLECTION_NAMES,
    );

    const pg = new PGlite();
    try {
      const db = createInMemoryWorkbenchDb(pg);
      const firstProd = await ensureProductWorkbenchTables(db);
      const secondProd = await ensureProductWorkbenchTables(db);
      expect(firstProd.executed).toBeGreaterThan(20);
      expect(secondProd.executed).toBe(firstProd.executed);

      const firstComm = await ensureCommercialLoopTables(db);
      const secondComm = await ensureCommercialLoopTables(db);
      expect(firstComm.executed).toBeGreaterThan(20);
      expect(secondComm.executed).toBe(firstComm.executed);

      for (const table of PRODUCT_WORKBENCH_COLLECTION_NAMES) {
        const reg = await pg.query(`SELECT to_regclass($1) AS rel`, [table]);
        expect((reg.rows[0] as any).rel).toBe(table);
      }

      // Verify additive columns on rd_post_launch_reviews & rd_business_cases
      const plrCols = await pg.query(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'rd_post_launch_reviews'`,
      );
      const colNames = plrCols.rows.map((r: any) => r.column_name);
      expect(colNames).toEqual(
        expect.arrayContaining([
          'record_mode',
          'product_id',
          'product_version_id',
          'actual_net_revenue_k',
          'actual_arr_k',
          'data_completeness_status',
          'evidence_source_json',
        ]),
      );
    } finally {
      await pg.close();
    }
  });

  it('reads authoritative ont_entities tree & planning tables read-only and gates planning.base_sync_records by canViewBusinessFinancials', async () => {
    const pg = new PGlite();
    try {
      await pg.exec(`
        CREATE TABLE public.ont_entities (
          id UUID PRIMARY KEY,
          entity_id UUID NOT NULL,
          entity_type TEXT NOT NULL,
          canonical_code TEXT NOT NULL,
          display_name TEXT NOT NULL,
          owner_line TEXT,
          status TEXT NOT NULL,
          attrs_json JSONB DEFAULT '{}'::jsonb,
          expired_at TIMESTAMPTZ
        );
        CREATE TABLE public.ont_entity_relations (
          id UUID PRIMARY KEY,
          from_entity_id UUID NOT NULL,
          relation_type TEXT NOT NULL,
          to_entity_id UUID NOT NULL,
          expired_at TIMESTAMPTZ
        );
        CREATE SCHEMA planning;
        CREATE TABLE planning.planning_lines (
          line_id TEXT PRIMARY KEY,
          record_id TEXT NOT NULL,
          product_line_id TEXT,
          name TEXT NOT NULL,
          status TEXT NOT NULL,
          is_active BOOLEAN DEFAULT TRUE
        );
        CREATE TABLE planning.plan_catalog_versions (
          line_id TEXT NOT NULL,
          product_line TEXT NOT NULL,
          baseline JSONB,
          ops JSONB DEFAULT '[]'::jsonb
        );
        CREATE TABLE planning.plan_items (
          record_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          business_key TEXT NOT NULL,
          body JSONB DEFAULT '{}'::jsonb
        );
        CREATE TABLE planning.base_sync_records (
          table_id TEXT NOT NULL,
          record_id TEXT NOT NULL,
          fields JSONB NOT NULL
        );

        INSERT INTO public.ont_entities (id, entity_id, entity_type, canonical_code, display_name, status, attrs_json)
        VALUES
          ('00000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'product_line', 'LINE-ACOUSTIC', '声学成像产品线', 'active', '{}'),
          ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002', 'product_model', 'DEMO-PRO-X1', '专业声像仪 X1', 'active', '{"primary_sap_code":"SAP-X1-001"}'),
          ('00000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000003', 'product_model', 'DEMO-CAND-Y2', '候选原型 Y2', 'draft', '{}');

        INSERT INTO public.ont_entity_relations (id, from_entity_id, relation_type, to_entity_id)
        VALUES
          ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002', 'BELONGS_TO_LINE', '10000000-0000-0000-0000-000000000001');

        INSERT INTO planning.planning_lines (line_id, record_id, product_line_id, name, status, is_active)
        VALUES ('line-1', 'rec-1', 'LINE-ACOUSTIC', '声学成像产品线', 'active', TRUE);

        INSERT INTO planning.base_sync_records (table_id, record_id, fields)
        VALUES ('tbl-fin', 'row-1', '{"产品线":"声学成像产品线","年度":"2026","net_revenue_k":12500}');
      `);

      const db = createInMemoryWorkbenchDb(pg);
      const engSnap = await readAuthoritativePlanningOntology(db, {
        canViewBusinessFinancials: false,
      });
      expect(engSnap.ontologyAvailable).toBe(true);
      expect(engSnap.planningAvailable).toBe(true);
      expect(engSnap.lineFinancials).toEqual([]);
      const x1 = engSnap.products.find((p) => p.productCode === 'DEMO-PRO-X1');
      const y2 = engSnap.products.find((p) => p.productCode === 'DEMO-CAND-Y2');
      expect(x1?.lifecycleKind).toBe('formal');
      expect(x1?.planningLineCode).toBe('L2');
      expect(x1?.planningLineName).toBe('声像产品线');
      expect(y2?.lifecycleKind).toBe('candidate');

      const finSnap = await readAuthoritativePlanningOntology(db, {
        canViewBusinessFinancials: true,
      });
      expect(finSnap.lineFinancials).toHaveLength(1);
      expect(finSnap.lineFinancials[0]!.metrics.net_revenue_k).toBe(12500);
    } finally {
      await pg.close();
    }
  });
});

describe('Wave 1B Product Workbench: Lifecycle, Explicit N:M Links, 90d PLR, Non-Additive Attribution, Simulations & Idempotent Closed Loop', () => {
  it('enforces candidate->formal anchor requirement and strict anti-heuristic explicit N:M project links', async () => {
    const db = createInMemoryWorkbenchDb();
    db.seedRole('100', 'planning_admin');
    const actions = createProductWorkbenchActions(db);

    // Seed an IPD project whose name & work_item_id match the product code identically!
    await db.getCollection('rd_projects').model.create({
      id: 1,
      work_item_id: 'DEMO-PRO-X1',
      name: 'DEMO-PRO-X1',
      stage: '开发',
      status: 'in_progress',
      is_test: false,
    });

    // Create candidate product
    const createCtx = makeCtx(db, '100', {
      product_code: 'DEMO-PRO-X1',
      display_name: 'DEMO-PRO-X1',
      lifecycle_kind: 'candidate',
      lifecycle_stage: 'planning',
    });
    await actions.productCreate(createCtx, async () => {});
    expect(createCtx.status).toBe(201);
    const product = createCtx.body.data;

    // Anti-heuristic invariant: identical name/code project MUST remain unlinked until explicitly linked!
    const catBefore = makeCtx(db, '100');
    await actions.productCatalogList(catBefore, async () => {});
    expect(catBefore.status).toBe(200);
    expect(catBefore.body.data.unlinkedProjects).toEqual([
      expect.objectContaining({ work_item_id: 'DEMO-PRO-X1', unlinked: true }),
    ]);

    // Promote candidate -> formal WITHOUT anchor fails 400
    const badPromote = makeCtx(db, '100', {
      id: product.id,
      expected_lock_version: 1,
    });
    await actions.productPromoteFormal(badPromote, async () => {});
    expect(badPromote.status).toBe(400);
    expect(badPromote.body.error.code).toBe('FORMAL_ANCHOR_REQUIRED');

    // Promote candidate -> formal WITH ontology_entity_id succeeds under CAS
    const okPromote = makeCtx(db, '100', {
      id: product.id,
      expected_lock_version: 1,
      ontology_entity_id: '10000000-0000-0000-0000-000000000002',
    });
    await actions.productPromoteFormal(okPromote, async () => {});
    expect(okPromote.status).toBe(200);
    expect(okPromote.body.data.lifecycle_kind).toBe('formal');
    expect(okPromote.body.data.lock_version).toBe(2);

    // Create version + explicit N:M link
    const verCtx = makeCtx(db, '100', {
      product_id: product.id,
      version_code: 'V2.0',
      version_track: 'in_dev',
      status: 'active',
    });
    await actions.productVersionUpsert(verCtx, async () => {});
    expect(verCtx.status).toBe(200);
    const ver = verCtx.body.data;

    const linkCtx = makeCtx(db, '100', {
      product_id: product.id,
      project_work_item_id: 'DEMO-PRO-X1',
      target_version_id: ver.id,
      link_role: 'primary_delivery',
      is_primary: true,
    });
    await actions.productProjectLinkCreate(linkCtx, async () => {});
    expect(linkCtx.status).toBe(201);

    const catAfter = makeCtx(db, '100');
    await actions.productCatalogList(catAfter, async () => {});
    expect(catAfter.body.data.unlinkedProjects).toEqual([]);
  });

  it('preserves NULL != 0 in 90d PLR, never sums proLeadAssistRevenueK into portfolioNetRevenueK, and physically isolates simulations', async () => {
    const db = createInMemoryWorkbenchDb();
    db.seedRole('100', 'planning_admin');
    await db.getCollection('rd_projects').model.create({
      id: 501,
      work_item_id: 'WI-501',
      name: '示例研发项目 501',
      status: 'open',
    });
    const commActions = createCommercialLoopActions(db);
    const prodActions = createProductWorkbenchActions(db);

    // Create two products (consumer entry + pro device)
    const p1Ctx = makeCtx(db, '100', {
      product_code: 'DEMO-ENTRY-1',
      display_name: '入门消费机型',
      lifecycle_kind: 'candidate',
    });
    await prodActions.productCreate(p1Ctx, async () => {});
    const p1 = p1Ctx.body.data;

    const p2Ctx = makeCtx(db, '100', {
      product_code: 'DEMO-PRO-1',
      display_name: '专业高端机型',
      lifecycle_kind: 'candidate',
    });
    await prodActions.productCreate(p2Ctx, async () => {});
    const p2 = p2Ctx.body.data;

    // 1. Create 90d PLR with actual_net_revenue_k = 500, leaving actual_arr_k & actual_units as NULL (未接入)
    const plrCtx = makeCtx(db, '100', {
      project_id: 501,
      product_id: p1.id,
      review_window: 'day_90',
      planned_revenue_k: 600,
      actual_revenue_k: 500,
      planned_margin_pct: 55,
      actual_margin_pct: 52,
      actual_net_revenue_k: 500,
      actual_gross_margin_pct: 52,
      actual_arr_k: null,
      actual_units: null,
      data_completeness_status: 'partial',
    });
    await commActions.plrCreate(plrCtx, async () => {});
    expect(plrCtx.status).toBe(201);
    const plr = plrCtx.body.data;
    expect(plr.record_mode).toBe('actual');
    expect(plr.actual_arr_k).toBeNull();
    expect(plr.actual_units).toBeNull();
    expect(plr.actual_net_revenue_k).toBe(500);

    // 2. Create non-additive Pro-Device Lead Attribution (300k booked rev)
    const attrCtx = makeCtx(db, '100', {
      source_product_id: p1.id,
      target_pro_product_id: p2.id,
      review_window: 'day_90',
      qualified_leads_count: 40,
      converted_orders_count: 5,
      attributed_pipeline_k: 800,
      attributed_booked_rev_k: 300,
      verification_status: 'verified',
    });
    await prodActions.leadAttributionUpsert(attrCtx, async () => {});
    expect(attrCtx.status).toBe(200);
    expect(attrCtx.body.data.attribution_rule).toBe('assist_non_additive');

    // 3. Create isolated Commercial Simulation (99999k simulated rev)
    const simCtx = makeCtx(db, '100', {
      product_id: p1.id,
      base_plr_id: plr.id,
      scenario_name: '激进提价沙盘',
      assumptions_json: { priceMultiplier: 1.5 },
      simulated_metrics_json: { actual_net_revenue_k: 99999 },
    });
    await prodActions.commercialSimulationCreate(simCtx, async () => {});
    expect(simCtx.status).toBe(201);
    expect(simCtx.body.data.dataMode).toBe('simulation');

    // 4. Verify bizOverviewSummary & growthSummary:
    //    - directProductRevenueK === 500
    //    - proLeadAssistRevenueK === 300 (separate!)
    //    - portfolioNetRevenueK === 500 (NEVER 800, NEVER polluted by 99999 simulation!)
    const bizCtx = makeCtx(db, '100');
    await prodActions.bizOverviewSummary(bizCtx, async () => {});
    expect(bizCtx.status).toBe(200);
    expect(bizCtx.body.data.directProductRevenueK).toBe(500);
    expect(bizCtx.body.data.proLeadAssistRevenueK).toBe(300);
    expect(bizCtx.body.data.portfolioNetRevenueK).toBe(500);

    const growthCtx = makeCtx(db, '100');
    await prodActions.growthSummary(growthCtx, async () => {});
    expect(growthCtx.status).toBe(200);
    expect(growthCtx.body.data.commercialPerformance.directProductRevenueK).toBe(500);
    expect(growthCtx.body.data.commercialPerformance.proLeadAssistRevenueK).toBe(300);
    expect(growthCtx.body.data.commercialPerformance.portfolioNetRevenueK).toBe(500);
    expect(growthCtx.body.data.simulationsIsolated).toEqual({ dataMode: 'simulation', count: 1 });
  });

  it('executes idempotent plrConvertGapToAction and separate-round plrReopenGapVerification with Workbox/Inbox deduplication', async () => {
    const db = createInMemoryWorkbenchDb();
    db.seedRole('100', 'planning_admin');
    db.seedRole('2001', 'rd_member');
    await db.getCollection('rd_projects').model.create({ id: 501, work_item_id: 'WI-501' });
    await db.getCollection('rd_post_launch_reviews').model.create({
      id: 77,
      project_id: 501,
      review_window: 'day_90',
      planned_revenue_k: 600,
      actual_revenue_k: 420,
      planned_margin_pct: 55,
      actual_margin_pct: 48,
      variance_pct: -30,
      verdict: 'pivot_needed',
    });

    const actions = createProductWorkbenchActions(db);
    const payload = {
      idempotency_key: 'plr-77-gross-margin-gap',
      plr_id: 77,
      metric_key: 'sku_gross_margin',
      target_value: 55,
      actual_value: 48,
      gap_summary: 'BOM 关键传感器成本偏高导致毛利偏差 7pp',
      assignee_user_id: '2001',
      project_id: 'WI-501',
    };

    const first = makeCtx(db, '100', payload);
    await actions.plrConvertGapToAction(first, async () => {});
    expect(first.status).toBe(200);
    expect(first.body.data.idempotentHit).toBe(false);
    expect(first.body.data.requirement.source).toBe('复盘纠偏');
    expect(first.body.data.task.assignee_user_id).toBe('2001');

    // Repeat call with same idempotency_key -> idempotentHit: true, ZERO duplicates!
    const repeat = makeCtx(db, '100', payload);
    await actions.plrConvertGapToAction(repeat, async () => {});
    expect(repeat.status).toBe(200);
    expect(repeat.body.data.idempotentHit).toBe(true);
    expect(repeat.body.data.gapAction.id).toBe(first.body.data.gapAction.id);
    expect((await db.getCollection('rd_ipd_requirements').model.findAll()).length).toBe(1);
    expect((await db.getCollection('rd_ipd_tasks').model.findAll()).length).toBe(1);

    // Reopen verification round -> round increments to 2 & creates distinct R2 task
    const reopen = makeCtx(db, '100', {
      gap_action_id: first.body.data.gapAction.id,
      expected_lock_version: 1,
      reason: '二供切换成本复测未达标，需二轮复验',
    });
    await actions.plrReopenGapVerification(reopen, async () => {});
    expect(reopen.status).toBe(200);
    expect(reopen.body.data.verificationRound).toBe(2);
    expect(reopen.body.data.task.task_code).toContain('-R2-');

    // Workbox / Unified Inbox verification:
    // 1. Round 1 and Round 2 verification tasks are counted SEPARATELY (2 distinct dedupeKeys/rounds!)
    // 2. Duplicate approval reference (direct + delegated for same drawing package & same round) collapses to 1!
    // 3. Unassigned rd_insight_recommendations are STRICTLY excluded from pendingCountAdapter!
    await db.getCollection('rd_plm_drawing_packages').model.create({
      id: 901,
      package_code: 'PKG-DEDUPE-1',
      package_name: '结构总装图包',
      status: 'in_signoff',
      signoff_round: 1,
      created_by_user_id: '9999',
      owner_user_id: '9999',
    });
    await db.getCollection('rd_plm_package_signoffs').model.create({
      id: 91,
      package_id: 'PKG-DEDUPE-1',
      round: 1,
      decision: 'pending',
      signer_user_id: '2001',
      signer_role: '结构评审',
    });
    await db.getCollection('rd_plm_package_signoffs').model.create({
      id: 92,
      package_id: 'PKG-DEDUPE-1',
      round: 1,
      decision: 'pending',
      signer_user_id: '2002',
      signer_role: '结构复核',
    });
    await db.getCollection('rd_approval_delegations').model.create({
      id: 10,
      delegator_user_id: '2002',
      delegator_name: '结构工程师',
      delegate_user_id: '2001',
      delegate_name: '研发工程师',
      scope: 'drawing_signoff',
      valid_from: '2026-12-01T00:00:00.000Z',
      valid_to: '2026-12-30T00:00:00.000Z',
      reason: '出差',
      status: 'active',
      lock_version: 1,
    });
    // Seed 5 unassigned insight recommendations that MUST NOT inflate pendingCountAdapter!
    for (let i = 0; i < 5; i++) {
      await db.getCollection('rd_insight_recommendations').model.create({
        id: 800 + i,
        status: 'open',
        title: `Unassigned Rec ${i}`,
      });
    }

    const workbox = await getWorkboxSummary(
      db,
      { userId: '2001', name: '研发工程师', roles: ['rd_member'], dbRolesVerified: true },
      { now: new Date('2026-12-15T12:00:00.000Z') },
    );
    // 2 separate verification rounds for gap action tasks
    expect(workbox.myTasks).toHaveLength(2);
    expect(new Set(workbox.myTasks.map((t) => t.round))).toEqual(new Set([1, 2]));
    expect(new Set(workbox.myTasks.map((t) => t.dedupeKey)).size).toBe(2);
    // Duplicate same-round drawing signoff (direct + delegated) collapses into 1 preferring direct!
    expect(workbox.myApprovals).toHaveLength(1);
    expect(workbox.myApprovals[0]!.dedupeKey).toBe('rd:drawing_signoff:PKG-DEDUPE-1:r1');
    expect(workbox.myApprovals[0]!.isDelegated).toBe(false);

    // Shell pendingCountAdapter returns 2 tasks + 1 approval = 3 (ZERO unassigned insights!)
    const shellKey = Symbol.for('soundworkbench.shell.registries');
    const rt = globalThis as any;
    const prev = rt[shellKey];
    const rm = {};
    let regDomain: any;
    rt[shellKey] = new WeakMap([
      [rm, { getSnapshot: () => [], register: (d: any) => { regDomain = d; return () => {}; } }],
    ]);
    try {
      registerRdShellDomain(rm, db);
      const pending = await regDomain.pendingCountAdapter({ userId: '2001', roles: ['rd_member'] });
      expect(pending.count).toBe(3);
      expect(pending.items.some((i: any) => i.id === 'rd:recommendations')).toBe(false);
    } finally {
      if (prev) rt[shellKey] = prev;
      else delete rt[shellKey];
    }
  });

  it('groups the five canonical lines by code, deduplicates linked projects and excludes test or closed milestones', async () => {
    const db = createInMemoryWorkbenchDb();
    db.seedRole('100', 'planning_admin');
    const seed = async (table: string, rows: object[]) => {
      for (const row of rows) await db.getCollection(table).model.create(row);
    };
    await seed('rd_products', [
      { id: 1, product_code: 'X1', planning_line_code: 'EL', lifecycle_kind: 'formal' },
      { id: 2, product_code: 'X2', planning_line_code: 'L1', lifecycle_kind: 'candidate' },
      { id: 3, product_code: 'X3', planning_line_code: 'L4/DA', lifecycle_kind: 'formal' },
      { id: 4, product_code: 'X4', planning_line_code: 'unmapped', lifecycle_kind: 'candidate' },
    ]);
    await seed('rd_projects', [
      { work_item_id: 'a', status: 'open', stage: '验证', overdue_days: 2 },
      { work_item_id: 'b', status: 'open', stage: '开发', line_name: '传感器产品线' },
      { work_item_id: 'c', status: 'done', stage: '发布', overdue_days: 5 },
      { work_item_id: 'd', status: 'open', is_test: true },
      { work_item_id: 'e', status: 'open', data_source: 'seed' },
    ]);
    await seed('rd_product_project_links', [
      { product_id: 1, project_work_item_id: 'a' }, { product_id: 2, project_work_item_id: 'a' },
      { product_id: 3, project_work_item_id: 'c' },
    ]);
    await seed('rd_workflow_nodes', [
      { project_work_item_id: 'a', node_type: 'gate', status: 'finished', delay_days: 5 },
      { project_work_item_id: 'a', node_type: 'gate', status: 'doing', delay_days: 1 },
      { project_work_item_id: 'c', node_type: 'gate', status: 'doing', delay_days: 3 },
      { project_work_item_id: 'b', node_type: 'activity', status: 'doing', delay_days: 3 },
    ]);
    await seed('rd_ipd_issues', [{ status: 'open' }, { status: 'closed' }]);
    await seed('rd_rma_feedbacks', [{ severity: 'S1' }]);
    await seed('rd_post_launch_reviews', [
      { record_mode: 'actual', review_window: 'day_90', actual_net_revenue_k: null },
      { record_mode: 'simulation', review_window: 'day_90', actual_net_revenue_k: 200 },
      { record_mode: 'actual', review_window: 'day_180', actual_net_revenue_k: 200 },
      { record_mode: 'actual', review_window: 'day_90', actual_net_revenue_k: 0, data_completeness_status: 'verified' },
    ]);
    const actions = createProductWorkbenchActions(db);
    const ctx = makeCtx(db, '100');
    await actions.bizOverviewSummary(ctx, async () => {});
    const data = ctx.body.data;
    expect(data.lineSummaries.map((l: any) => [l.lineCode, l.abbreviation, l.lineName, l.productCount, l.activeProjectCount])).toEqual([
      ['L1', 'EL', '电声', 2, 1], ['L2', 'IM', '声像', 0, 0], ['L3', 'NO', '噪声', 0, 0],
      ['L4', 'DA', '数采', 1, 0], ['L5', 'SE', '传感', 0, 1],
    ]);
    expect(data.deliveryHealth).toMatchObject({
      activeProjectsTotal: 2, explicitlyLinkedProjects: 1, unlinkedProjects: 1, overdueProjects: 1,
      milestones: { total: 2, completed: 1, overdue: 1 },
    });
    expect(data.deliveryHealth.stageDistribution).toContainEqual({ stage: '开发', count: 1 });
    expect(data.qualityHealth).toEqual({ openIpdIssues: 1, rmaFeedbacksCount: 1 });
    expect(data.portfolioNetRevenueK).toBe(0);
    expect(data.avgActualGrossMarginPct).toBeNull();
    expect(data.plr90dSummary.totalActualReviews).toBe(1);
    const gaps = makeCtx(db, '100');
    await actions.dataGapRegistryList(gaps, async () => {});
    expect(gaps.body.data.items.find((i: any) => i.metric_key === 'sku_gross_margin').status).toBe('not_connected');
    expect(gaps.body.data.items.find((i: any) => i.metric_key === 'sku_net_revenue').status).toBe('connected');
  });

  it('never backfills historical weeks from current totals, including a single observed week', async () => {
    const db = createInMemoryWorkbenchDb();
    db.seedRole('eng', 'rd_member');
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-16T12:00:00Z'));
    try {
      const read = async () => {
        const ctx = makeCtx(db, 'eng');
        await createProductWorkbenchActions(db).bizOverviewSummary(ctx, async () => {});
        expect(ctx.status).toBe(200);
        return ctx.body.data;
      };
      const seed = (table: string, values: object) => db.getCollection(table).model.create(values);
      await seed('rd_projects', { work_item_id: 'a', status: 'open' });
      const gate = { project_work_item_id: 'a', node_type: 'gate', status: 'finished' };
      await seed('rd_workflow_nodes', gate);
      await seed('rd_ipd_issues', { status: 'open', createdAt: 'invalid' });
      await seed('rd_ipd_timesheets', { hours: 12, entry_date: '2026-12-17' });
      const empty = await read();
      expect(empty.deliveryHealth.milestones.completed).toBe(1);
      expect(empty.qualityHealth.openIpdIssues).toBe(1);
      expect(empty.cockpitVisuals).toMatchObject({
        deliveryTrend: [], hasEnoughHistory: false, productTrend: [],
        hoursSummary: { total30d: 0, trend: [], hasEnoughHistory: false },
      });

      await seed('rd_workflow_nodes', { ...gate, actual_end: '2026-12-14' });
      await seed('rd_workflow_nodes', { ...gate, status: 'done', actual_end: '2026-12-15' });
      await seed('rd_ipd_issues', { status: 'open', createdAt: new Date('2026-12-14T00:00:00Z') });
      await seed('rd_ipd_issues', { status: 'closed', createdAt: '2026-12-09' });
      await seed('rd_ipd_timesheets', { hours: 2.5, entry_date: '2026-12-15' });
      await seed('rd_ipd_timesheets', { hours: 1, entry_date: '2026-12-14' });
      await seed('rd_products', { product_code: 'X1', planning_line_code: 'EL', created_at: '2026-12-15' });
      const single = (await read()).cockpitVisuals;
      expect(single.hasEnoughHistory).toBe(false);
      expect(single.deliveryTrend).toEqual([{ label: '12/14', weekIndex: 5, completedGates: 2, openIssues: 1 }]);
      expect(single.productTrend).toEqual([{ label: '12/14', weekIndex: 5, newProducts: 1 }]);
      expect(single.hoursSummary).toEqual({
        total30d: 3.5, hasEnoughHistory: false, trend: [{ label: '12/14', weekIndex: 5, hours: 3.5 }],
      });

      await seed('rd_workflow_nodes', { ...gate, actual_end: '2026-12-06' });
      await seed('rd_ipd_timesheets', { hours: 7, entry_date: '2026-12-02' });
      const sparse = (await read()).cockpitVisuals;
      expect(sparse.hasEnoughHistory).toBe(true);
      expect(sparse.deliveryTrend).toEqual([
        { label: '11/30', weekIndex: 3, completedGates: 1, openIssues: null }, ...single.deliveryTrend,
      ]);
      expect(sparse.hoursSummary.hasEnoughHistory).toBe(true);
      expect(sparse.hoursSummary.trend).toEqual([{ label: '11/30', weekIndex: 3, hours: 7 }, ...single.hoursSummary.trend]);
    } finally {
      now.mockRestore();
    }
  });

  it('maps five actual product lines from JSON sync records without mixing periods, budgets or roles', async () => {
    const pg = new PGlite();
    try {
      await pg.exec(`
        CREATE SCHEMA planning;
        CREATE TABLE planning.base_sync_records (table_id TEXT, record_id TEXT, fields JSON);
        INSERT INTO planning.base_sync_records VALUES
          ('s','1','{"维度":"产品线","产品线":"电声产品线","年度":2026,"月份":1,"累计出货额":800}'),
          ('s','2','{"维度":"产品线","产品线":"电声产品线","年度":2026,"月份":2,"累计出货额":1234,"预算":9}'),
          ('s','3','{"维度":"产品线","产品线":"电声产品线","年度":2026,"月份":2,"累计毛利额":321}'),
          ('s','4','{"维度":"产品线","规范名称":"声学成像产品线","营收":0}'),
          ('s','5','{"维度":"产品线","产品线名称":"噪声监测产品线","net_revenue_k":336,"gross_margin_pct":13}'),
          ('s','6','{"维度":"产品线","line_code":"legacy","业务单元":"数据采集产品线","实际营收":447}'),
          ('s','7','{"维度":"产品线","名称":"传感器产品线","累计出货额（不含税）":558}'),
          ('s','8','{"维度":"销售部","产品线":"声像产品线","年度":2027,"营收":999}'),
          ('s','9','{"维度":"产品线","产品线":"电声产品线","年度":2027,"实际费用":22}');`);
      const db = createInMemoryWorkbenchDb(pg);
      db.seedRole('fin', 'admin');
      db.seedRole('eng', 'rd_member');
      const actions = createProductWorkbenchActions(db);
      const admin = makeCtx(db, 'fin');
      await actions.bizOverviewSummary(admin, async () => {});
      expect(admin.status).toBe(200);
      expect(admin.body.data.lineFinancials.map((r: any) => [r.lineCode, r.lineName, r.metrics])).toEqual([
        ['L1', '电声产品线', { 累计出货额: 1234, 累计毛利额: 321 }],
        ['L2', '声像产品线', { 营收: 0 }],
        ['L3', '噪声产品线', { net_revenue_k: 336, gross_margin_pct: 13 }],
        ['L4', '数采产品线', { 实际营收: 447 }],
        ['L5', '传感产品线', { '累计出货额（不含税）': 558 }],
      ]);
      expect(admin.body.data.directProductRevenueK).toBeNull();
      db.queryCalls.length = 0;
      const eng = makeCtx(db, 'eng');
      await actions.bizOverviewSummary(eng, async () => {});
      expect(eng.body.data.financialsRestricted).toBe(true);
      expect(JSON.stringify(eng.body.data)).not.toMatch(/lineFinancials|1234|Revenue|Margin|营收|毛利|出货额|预算|金额/);
      expect(db.queryCalls.some((sql: string) => sql.includes('base_sync_records'))).toBe(false);
    } finally {
      await pg.close();
    }
  });

  it('keeps combined actuals at their original scope and compares normalized fiscal periods', async () => {
    const pg = new PGlite();
    try {
      await pg.exec(`
        CREATE SCHEMA planning;
        CREATE TABLE planning.base_sync_records (table_id TEXT, record_id TEXT, fields JSONB);
        INSERT INTO planning.base_sync_records VALUES
          ('s','a','{"产品线":"示例组甲（传感器、声学成像、声像）","年度":"2026","月份":11,"累计出货额":123}'),
          ('s','b','{"产品线":"示例组甲（传感器、声学成像、声像）","line_code":"IM","年度":"2026年度","月份":"12月","累计出货额":8765}'),
          ('s','c','{"产品线":"示例组甲（传感器、声学成像、声像）","年度":"FY2026","月份":12,"毛利额":210}'),
          ('s','d','{"业务单元":"示例组乙 L1/EL + NO + DA","年度":"2026年","会计期间":12,"金额（人民币）":8}'),
          ('s','e','{"业务单元":"示例组乙 L1/EL + NO + DA","年度":"FY2026","会计期间":12,"金额（人民币）":7}'),
          ('s','f','{"产品线名称":"NOISE 噪声监测","年度":"2026FY","月份":12,"金额（人民币）":5}'),
          ('s','g','{"产品线":"声像产品线","年度":"2026年度","月份":12,"累计出货额":0}'),
          ('s','h','{"产品线":"电声、数采销售部","年度":"2026年度","月份":12,"营收":99}');`);
      const db = createInMemoryWorkbenchDb(pg);
      db.seedRole('fin', 'admin');
      db.seedRole('eng', 'rd_member');
      const actions = createProductWorkbenchActions(db);
      const admin = makeCtx(db, 'fin');
      await actions.bizOverviewSummary(admin, async () => {});
      const rows = admin.body.data.lineFinancials;
      expect(rows).toHaveLength(4);
      expect(rows).toEqual(expect.arrayContaining([
        {
          tableId: 's', recordId: 'b', fiscalYear: '2026', month: 12, isCombinedGroup: true,
          lineName: '示例组甲（传感器、声学成像、声像）', coveredLineCodes: ['L2', 'L5'],
          coveredLineNames: ['声像产品线', '传感产品线'], metrics: { 累计出货额: 8765, 毛利额: 210 },
        },
        {
          tableId: 's', recordId: 'e', fiscalYear: '2026', month: 12, isCombinedGroup: true,
          lineName: '示例组乙 L1/EL + NO + DA', coveredLineCodes: ['L1', 'L3', 'L4'],
          coveredLineNames: ['电声产品线', '噪声产品线', '数采产品线'], metrics: { '金额（人民币）': 15 },
        },
        expect.objectContaining({ lineCode: 'L3', fiscalYear: '2026', metrics: { '金额（人民币）': 5 } }),
        expect.objectContaining({ lineCode: 'L2', fiscalYear: '2026', metrics: { 累计出货额: 0 } }),
      ]));
      db.queryCalls.length = 0;
      const eng = makeCtx(db, 'eng');
      await actions.bizOverviewSummary(eng, async () => {});
      expect(eng.body.data.financialsRestricted).toBe(true);
      expect(JSON.stringify(eng.body.data)).not.toMatch(/lineFinancials|isCombinedGroup|coveredLine|示例组|8765/);
      expect(db.queryCalls.some((sql: string) => sql.includes('base_sync_records'))).toBe(false);
    } finally {
      await pg.close();
    }
  });

  it('reads only latest line actuals beyond the first 200 rows and never reads them for restricted roles', async () => {
    const pg = new PGlite();
    try {
      await pg.exec(`
        CREATE SCHEMA planning;
        CREATE TABLE planning.base_sync_records (table_id TEXT, record_id TEXT, fields JSONB);
        INSERT INTO planning.base_sync_records SELECT 's', i::text, '{}'::jsonb FROM generate_series(1, 201) i;
        INSERT INTO planning.base_sync_records VALUES
          ('s', 'a', '{"产品线":"EL","年度":"2026","月份":"1","累计实际费用":5000}'),
          ('s', 'b', '{"产品线":[{"text":"电声产品线"}],"年度":"2026年","月份":"2","累计实际费用":"4521","费用期间起始日":1738252800000,"预算":333}'),
          ('s', 'c', '{"产品线":"EL","年度":"2026","月份":"3","record_mode":"simulation","累计实际费用":9999}'),
          ('s', 'd', '{"产品线":"其他","净营收千元":123}'),
          ('s', 'e', '{"业务单元":"IM","年度":2026," 会计期间 ":1,"金额（人民币）":245}'),
          ('s', 'f', '{"业务单元":"IM","年度":2026," 会计期间 ":2,"金额（人民币）":10}'),
          ('s', 'g', '{"业务单元":"IM","年度":2026," 会计期间 ":2,"金额（人民币）":8,"费用期间截止日":"2026-02-28"}');`);
      const db = createInMemoryWorkbenchDb(pg);
      db.seedRole('fin', 'planning_admin');
      const actions = createProductWorkbenchActions(db);
      const ctx = makeCtx(db, 'fin');
      await actions.bizOverviewSummary(ctx, async () => {});
      expect(ctx.body.data.lineFinancials).toEqual([{
        lineCode: 'L1', lineName: '电声产品线', tableId: 's', recordId: 'b', fiscalYear: '2026', month: 2,
        metrics: { 累计实际费用: 4521, 费用期间起始日: 1738252800000 },
      }, {
        lineCode: 'L2', lineName: '声像产品线', tableId: 's', recordId: 'g', fiscalYear: '2026', month: 2,
        metrics: { '金额（人民币）': 18, 费用期间截止日: Date.parse('2026-02-28') },
      }]);
      db.queryCalls.length = 0;
      await db.getCollection('rd_data_gap_registry').model.create({
        metric_key: 'sku_net_revenue', is_financial: false, domain: 'engineering', source_system: '秘密 4521',
      });
      for (const roles of [['rd_member'], ['rd_member', 'planning_reader'], ['rd_builder'], ['rd_viewer']]) {
        const uid = roles.join('-');
        roles.forEach((role) => db.seedRole(uid, role));
        for (const action of [actions.bizOverviewSummary, actions.dataGapRegistryList]) {
          const eng = makeCtx(db, uid);
          await action(eng, async () => {});
          expect(eng.status).toBe(200);
          expect(eng.body.data.financialsRestricted).toBe(true);
          expect(JSON.stringify(eng.body.data)).not.toMatch(/4521|lineFinancials|Revenue|Margin|plr90d|营收|费用|毛利|归因/);
        }
      }
      expect(db.queryCalls.some((sql: string) => sql.includes('base_sync_records'))).toBe(false);
    } finally {
      await pg.close();
    }
  });

  it('probes live table row counts in dataGapRegistryList and executes single-batch plmBomLinkedDocs with Ex-guard flags', async () => {
    const db = createInMemoryWorkbenchDb();
    db.seedRole('100', 'planning_admin');
    db.seedRole('200', 'rd_member');

    // Seed 1 row in rd_rma_feedbacks so rma_quality_feedbacks probes as 'connected'
    await db.getCollection('rd_rma_feedbacks').model.create({ id: 1, severity: 'S1' });

    const actions = createProductWorkbenchActions(db);
    const listFin = makeCtx(db, '100');
    await actions.dataGapRegistryList(listFin, async () => {});
    expect(listFin.status).toBe(200);
    const rmaEntry = listFin.body.data.items.find((i: any) => i.metric_key === 'rma_quality_feedbacks');
    const revEntry = listFin.body.data.items.find((i: any) => i.metric_key === 'sku_net_revenue');
    expect(rmaEntry.status).toBe('connected');
    expect(rmaEntry.probedRowCount).toBe(1);
    expect(revEntry.status).toBe('not_connected');

    // Restricted responses omit the full financial row, including free text and source metadata.
    const listEng = makeCtx(db, '200');
    await actions.dataGapRegistryList(listEng, async () => {});
    expect(listEng.status).toBe(200);
    expect(listEng.body.data.financialsRestricted).toBe(true);
    const engRevEntry = listEng.body.data.items.find((i: any) => i.metric_key === 'sku_net_revenue');
    expect(engRevEntry).toBeUndefined();
    expect(listEng.body.data.items.every((i: any) => !i.is_financial)).toBe(true);

    // BOM batch linked docs (single batch, zero N+1) + active Ex-guard lock check
    await db.getCollection('rd_plm_files').model.create({
      file_id: 'F-001',
      sap_code: 'SAP-EX-100',
      file_name: 'ex-housing.pdf',
      file_category: 'pdf_2d',
      version: 'B.1',
      lifecycle: '已发布',
      drawing_package_id: 'PKG-EX-1',
      signoff_locked: false,
    });
    await db.getCollection('rd_plm_drawing_packages').model.create({
      package_code: 'PKG-EX-1',
      package_name: '防爆外壳受控图包',
      product_code: 'SAP-EX-100',
      version: 'V1.0',
      stage_stamp: 'formal',
      status: 'released',
      signoff_round: 1,
      sign_before_download: true,
    });
    await db.getCollection('rd_plm_ex_guard_locks').model.create({
      id: 301,
      part_sap_code: 'SAP-EX-100',
      parent_sap_code: null,
      guard_type: 'ex_proof',
      status: 'active',
      cert_no: 'EX-2026-001',
      reason: '本安关键件禁替',
    });

    const batch = await getBomLinkedDocsBatch(db, ['SAP-EX-100', 'SAP-CLEAN-200']);
    expect(batch.requestedCount).toBe(2);
    expect(batch.bySapCode['SAP-EX-100']!.hasActiveExLock).toBe(true);
    expect(batch.bySapCode['SAP-EX-100']!.files).toHaveLength(1);
    expect(batch.bySapCode['SAP-EX-100']!.drawingPackages).toHaveLength(1);
    expect(batch.bySapCode['SAP-EX-100']!.signoffSummary.releasedCount).toBe(1);
    expect(batch.bySapCode['SAP-CLEAN-200']!.hasActiveExLock).toBe(false);

    // Reject > 500 sapCodes
    const tooMany = Array.from({ length: 501 }, (_, i) => `SAP-${i}`);
    await expect(getBomLinkedDocsBatch(db, tooMany)).rejects.toMatchObject({
      code: 'SAP_CODES_LIMIT_EXCEEDED',
      status: 400,
    });
  });

  it('falls back to authoritative ont_entities in productDetailGet (200 by code/entityId, 404 for unknown) and counts merged authoritative models in bizOverviewSummary', async () => {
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
        INSERT INTO public.ont_entities (entity_id, entity_type, canonical_code, display_name, owner_line, status, attrs_json)
        VALUES
          ('ent_line_ac', 'product_line', 'LINE-AC', '示例声学产品线', NULL, 'active', '{}'::jsonb),
          ('ent_model_3015', 'product_model', 'SYN-3015', '合成声学分析仪 3015', 'LINE-AC', 'active', '{"sap_code":"SAP-3015"}'::jsonb),
          ('ent_model_3016', 'product_model', 'SYN-3016', '合成候选原型 3016', 'LINE-AC', 'candidate', '{}'::jsonb);
        INSERT INTO public.ont_entity_relations (from_entity_id, to_entity_id, relation_type)
        VALUES
          ('ent_model_3015', 'ent_line_ac', 'BELONGS_TO_LINE'),
          ('ent_model_3016', 'ent_line_ac', 'BELONGS_TO_LINE');
      `);

      const db = createInMemoryWorkbenchDb(pg);
      db.seedRole('100', 'rd_member');
      const actions = createProductWorkbenchActions(db);

      // 1. Lookup authoritative ontology model not in rd_products by product_code -> HTTP 200
      const byCode = makeCtx(db, '100', {}, { product_code: 'SYN-3015' });
      await actions.productDetailGet(byCode, async () => {});
      expect(byCode.status).toBe(200);
      expect(byCode.body.data.source).toBe('ontology');
      expect(byCode.body.data.product.id).toBeNull();
      expect(byCode.body.data.product.product_code).toBe('SYN-3015');
      expect(byCode.body.data.product.display_name).toBe('合成声学分析仪 3015');
      expect(byCode.body.data.product.identity_source).toBe('ontology');
      expect(byCode.body.data.product.planning_line_code).toBe('L1');
      expect(byCode.body.data.product.parent_line_name).toBe('电声产品线');
      expect(byCode.body.data.product.lifecycle_kind).toBe('formal');
      expect(byCode.body.data.bomStatus).toBe('sap_code_bound');
      expect(byCode.body.data.versions).toEqual([]);
      expect(byCode.body.data.projectLinks).toEqual([]);
      expect(byCode.body.data.dataGaps).toContain('governance_card_not_materialized');

      // 2. Lookup by ontology entity_id via ?id=ent_model_3016 -> HTTP 200
      const byEntityId = makeCtx(db, '100', {}, { id: 'ent_model_3016' });
      await actions.productDetailGet(byEntityId, async () => {});
      expect(byEntityId.status).toBe(200);
      expect(byEntityId.body.data.source).toBe('ontology');
      expect(byEntityId.body.data.product.product_code).toBe('SYN-3016');
      expect(byEntityId.body.data.product.lifecycle_kind).toBe('candidate');
      expect(byEntityId.body.data.bomStatus).toBe('not_connected');
      expect(byEntityId.body.data.dataGaps).toEqual([
        'governance_card_not_materialized',
        'sap_bom_not_bound',
      ]);

      // 3. Truly unknown code STILL returns 404 PRODUCT_NOT_FOUND
      const unknown = makeCtx(db, '100', {}, { product_code: 'UNKNOWN-9999' });
      await actions.productDetailGet(unknown, async () => {});
      expect(unknown.status).toBe(404);
      expect(unknown.body?.error?.code).toBe('PRODUCT_NOT_FOUND');

      // 4. bizOverviewSummary counts merged authoritative products (2 total: 1 formal + 1 candidate) even with 0 rd_products rows!
      const biz = makeCtx(db, '100');
      await actions.bizOverviewSummary(biz, async () => {});
      expect(biz.status).toBe(200);
      expect(biz.body.data.productPortfolio).toEqual({
        governedProductsTotal: 2,
        formalCount: 1,
        candidateCount: 1,
        governedCardsCount: 0,
        authoritativeLinesCount: 1,
        authoritativeModelsCount: 2,
      });
    } finally {
      await pg.close();
    }
  });
});
