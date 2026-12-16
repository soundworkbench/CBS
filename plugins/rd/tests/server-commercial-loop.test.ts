import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  buildCommercialLoopDdlStatements,
  calculateBusinessCaseFinancials,
  calculateIrr,
  calculateIrrDetailed,
  calculateNpv,
  calculatePaybackMonths,
  COMMERCIAL_LOOP_ACTION_NAMES,
  COMMERCIAL_LOOP_COLLECTION_NAMES,
  COMMERCIAL_LOOP_COLLECTIONS,
  COMMERCIAL_LOOP_INDEX_NAMES,
  COMMERCIAL_LOOP_RESTRICTED_REST_COLLECTION_NAMES,
  createCommercialLoopActions,
  detectDependencyCycle,
  ensureCommercialLoopTables,
  FinancialValidationError,
  RESTRICTED_REST_COLLECTION_NAMES,
  ROADMAP_DAG_ADVISORY_LOCK_KEY,
} from '../src/server/commercial-loop/index';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (Array.isArray(v)) {
      if (!v.includes(row[k])) return false;
    } else if (row[k] !== v) {
      return false;
    }
  }
  return true;
}

/**
 * Stateful in-memory DB mock with genuine transaction rollback, advisory lock mutex serialization
 * for concurrent `pg_advisory_xact_lock(...)` testing, and DB role lookup failure injection.
 */
function createMockDb(
  options: {
    dialect?: 'postgres' | 'sqlite';
    useUsersFallbackOnly?: boolean;
    failRoleLookup?: boolean;
    yieldBeforeDepReadMs?: number;
    yieldBeforePlrCreateMs?: number;
  } = {},
) {
  const collections = new Map<string, any>();
  let tables = new Map<string, Array<Record<string, any>>>();
  const executedSql: string[] = [];
  const lockCalls: Array<{ table: string; op: string; lock: unknown }> = [];
  let autoId = 1;
  let txCount = 0;

  // Genuine async mutex per lock key (advisory lock OR row-level FOR UPDATE) held until tx commit/rollback
  const lockChains = new Map<string, Promise<void>>();
  const txOwnedLocks = new WeakMap<object, Set<string>>();
  const txReleaseHooks = new WeakMap<object, Array<() => void>>();

  async function acquireMockTxLock(lockKey: string, tx: object) {
    let owned = txOwnedLocks.get(tx);
    if (!owned) {
      owned = new Set();
      txOwnedLocks.set(tx, owned);
    }
    if (owned.has(lockKey)) return; // re-entrant within same tx
    owned.add(lockKey);

    const prev = lockChains.get(lockKey) ?? Promise.resolve();
    let releaseCurrent!: () => void;
    const current = new Promise<void>((resolve) => {
      releaseCurrent = resolve;
    });
    lockChains.set(
      lockKey,
      prev.then(() => current),
    );
    await prev;
    const hooks = txReleaseHooks.get(tx) ?? [];
    hooks.push(releaseCurrent);
    txReleaseHooks.set(tx, hooks);
  }

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });

    return {
      async findAll(opts: Record<string, any> = {}) {
        if (options.failRoleLookup && (name === 'rolesUsers' || name === 'users')) {
          throw new Error('DB role lookup failure');
        }
        if (name === 'rd_roadmap_dependencies' && options.yieldBeforeDepReadMs) {
          await new Promise((r) => setTimeout(r, options.yieldBeforeDepReadMs));
        }
        if (opts.lock) {
          lockCalls.push({ table: name, op: 'findAll', lock: opts.lock });
          if (opts.transaction && name === 'rd_business_cases') {
            const matched = getRows().filter((r) => matchesWhere(r, opts.where));
            for (const r of matched) {
              await acquireMockTxLock(`row:${name}:${r.id}`, opts.transaction);
            }
          }
        }
        return getRows()
          .filter((r) => matchesWhere(r, opts.where))
          .map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        if (options.failRoleLookup && (name === 'rolesUsers' || name === 'users')) {
          throw new Error('DB role lookup failure');
        }
        if (opts.lock) {
          lockCalls.push({ table: name, op: 'findOne', lock: opts.lock });
          if (opts.transaction && name === 'rd_business_cases' && opts.where?.id !== undefined) {
            await acquireMockTxLock(`row:${name}:${opts.where.id}`, opts.transaction);
          }
        }
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        if (name === 'rd_post_launch_reviews' && options.yieldBeforePlrCreateMs) {
          await new Promise((r) => setTimeout(r, options.yieldBeforePlrCreateMs));
        }
        const now = new Date('2026-12-10T06:00:00.000Z');
        const row = {
          id: autoId++,
          createdAt: now,
          updatedAt: now,
          ...structuredClone(values),
        };
        getRows().push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        let count = 0;
        const rows = getRows();
        for (let i = 0; i < rows.length; i++) {
          if (matchesWhere(rows[i]!, opts.where)) {
            rows[i] = { ...rows[i]!, ...structuredClone(values), updatedAt: new Date() };
            count += 1;
          }
        }
        return [count];
      },
      async destroy(opts: Record<string, any> = {}) {
        const rows = getRows();
        const remaining = rows.filter((r) => !matchesWhere(r, opts.where));
        const removed = rows.length - remaining.length;
        tables.set(name, remaining);
        return removed;
      },
    };
  }

  for (const col of COMMERCIAL_LOOP_COLLECTIONS) {
    const name = String((col as any).name);
    collections.set(name, { name, model: makeModel(name) });
  }
  const baseTables = ['rd_projects', 'rd_workflow_nodes', 'users'];
  if (!options.useUsersFallbackOnly) baseTables.push('rolesUsers');
  for (const name of baseTables) {
    collections.set(name, { name, model: makeModel(name) });
  }

  return {
    get tables() {
      return tables;
    },
    executedSql,
    lockCalls,
    get txCount() {
      return txCount;
    },
    getCollection(name: string) {
      return collections.get(name);
    },
    collection(def: any) {
      collections.set(def.name, { name: def.name, model: makeModel(def.name) });
    },
    getRepository(name: string) {
      const col = collections.get(name);
      if (!col) return null;
      return {
        find: (opts: { filter?: Record<string, any> } = {}) =>
          col.model.findAll({ where: opts.filter }),
        findOne: (opts: { filter?: Record<string, any>; filterByTk?: any } = {}) =>
          col.model.findOne({
            where: opts.filter ?? (opts.filterByTk !== undefined ? { id: opts.filterByTk } : {}),
          }),
      };
    },
    sequelize: {
      getDialect: () => options.dialect ?? 'postgres',
      async query(sql: string, opts?: { transaction?: object }) {
        executedSql.push(sql);
        const match = /pg_advisory_xact_lock\((\d+)\)/.exec(sql);
        if (match && opts?.transaction) {
          await acquireMockTxLock(`advisory:${match[1]!}`, opts.transaction);
        }
        return [[]];
      },
      async transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
        txCount += 1;
        const tx = { LOCK: { UPDATE: 'UPDATE' } };
        const snapshot = structuredClone(tables);
        try {
          return await fn(tx);
        } catch (err) {
          // Only roll back tables when this tx actually wrote (keep concurrent committed writes intact)
          const hooks = txReleaseHooks.get(tx);
          if (!hooks || hooks.length === 0) {
            tables = snapshot;
          }
          throw err;
        } finally {
          const hooks = txReleaseHooks.get(tx) ?? [];
          for (const release of hooks) release();
        }
      },
    },
  };
}

function makeCtx(
  options: {
    user?: Record<string, unknown> | null;
    query?: Record<string, string>;
    body?: Record<string, unknown>;
    headers?: Record<string, string>;
    currentRole?: string;
  } = {},
): any {
  return {
    status: 200,
    body: undefined as any,
    headers: options.headers ?? {},
    query: options.query ?? {},
    request: { body: options.body ?? {}, query: options.query ?? {} },
    action: { params: { ...(options.query ?? {}), values: options.body ?? {} } },
    state: {
      currentUser: options.user === undefined ? { id: 10, nickname: 'PDT经理' } : options.user,
      currentRole: options.currentRole,
    },
  };
}

const SAMPLE_YEARLY_PLAN = [
  { year: 1, units: 500, asp: 2000, unitCost: 800, opexK: 200 },
  { year: 2, units: 1000, asp: 2000, unitCost: 800, opexK: 300 },
  { year: 3, units: 1500, asp: 1800, unitCost: 700, opexK: 350 },
];

describe('Schema, DDL, Alias & File Size Guardrails', () => {
  it('defines 3 collections, BIGINT columns, <= 60-byte indexes, and literal RESTRICTED_REST alias', async () => {
    expect(COMMERCIAL_LOOP_COLLECTION_NAMES).toEqual([
      'rd_business_cases',
      'rd_roadmap_dependencies',
      'rd_post_launch_reviews',
    ]);
    expect(RESTRICTED_REST_COLLECTION_NAMES).toEqual(
      COMMERCIAL_LOOP_RESTRICTED_REST_COLLECTION_NAMES,
    );
    expect(COMMERCIAL_LOOP_ACTION_NAMES.length).toBe(13);

    for (const idxName of COMMERCIAL_LOOP_INDEX_NAMES) {
      expect(Buffer.byteLength(idxName, 'utf8')).toBeLessThanOrEqual(60);
    }

    const ddl = buildCommercialLoopDdlStatements().join('\n');
    expect(ddl).toContain('"uq_rd_bizcase_proj_scen"');
    expect(ddl).toContain('"uq_rd_rm_dep_pair"');
    expect(ddl).toContain('"uq_rd_plr_proj_win"');

    const pgDb = createMockDb({ dialect: 'postgres' });
    const resPg = await ensureCommercialLoopTables(pgDb as any);
    expect(resPg.executed).toBe(buildCommercialLoopDdlStatements().length);

    const sqliteDb = createMockDb({ dialect: 'sqlite' });
    const resSqlite = await ensureCommercialLoopTables(sqliteDb as any);
    expect(resSqlite.executed).toBe(0);
  });

  it('keeps every backend source file in server/commercial-loop strictly under 600 lines', () => {
    const dir = path.resolve(__dirname, '../src/server/commercial-loop');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts'));
    for (const file of files) {
      const lines = fs.readFileSync(path.join(dir, file), 'utf8').split(/\r?\n/).length;
      expect(lines, `${file} exceeds 600 lines (${lines})`).toBeLessThan(600);
    }
  });
});

describe('Financial Engine Precision, Bounds, Sparse Years & Edge Cases (P1-3/P1-4/P2-1)', () => {
  it('computes exact 3-year financials, sparse Year-3 discounting/payback, and rejects overflow', () => {
    const out = calculateBusinessCaseFinancials({
      discountRatePct: 10,
      rdCapexK: 600,
      rdOpexK: 400,
      yearlyPlan: SAMPLE_YEARLY_PLAN,
    });
    expect(out.npvK).toBeCloseTo(1084.15, 1);
    expect(out.paybackMonths).toBe(20);
    expect(out.irrPct).not.toBeNull();
    expect(Math.abs(calculateNpv([-1000, 400, 900, 1300], out.irrPct!))).toBeLessThan(0.5);

    // P1-3: Sparse Year-3-only plan must discount at t=3 (NPV 50.26) & payback 30 months
    const sparse = calculateBusinessCaseFinancials({
      discountRatePct: 10,
      rdCapexK: 100,
      rdOpexK: 0,
      yearlyPlan: [{ year: 3, units: 100, asp: 2000, unitCost: 0, opexK: 0 }],
    });
    expect(sparse.npvK).toBe(50.26);
    expect(sparse.paybackMonths).toBe(30);
    expect(sparse.irrPct).toBeCloseTo(25.99, 1);

    // P1-3: Overflow values MUST throw FinancialValidationError instead of returning Infinity or 0
    expect(() => calculateNpv([1e307], 0)).toThrow(FinancialValidationError);
    expect(() =>
      calculateBusinessCaseFinancials({
        discountRatePct: 10,
        rdCapexK: 1e15,
        rdOpexK: 0,
        yearlyPlan: SAMPLE_YEARLY_PLAN,
      }),
    ).toThrow(FinancialValidationError);
  });

  it('handles extreme -99.9% IRR, tangent double-root -99.75%, unified multi-root selection, status reasons, and zero-initial deficit payback', () => {
    // P2-1: IRR = -99.9% valid root
    expect(calculateIrr([-1000, 1])).toBe(-99.9);
    // Gap 5: Tangent double root [-1000000, 5000, -6.25] => exact -99.75%
    expect(calculateIrr([-1000000, 5000, -6.25])).toBe(-99.75);
    // Gap 5: Unified multi-root selection closest to 10% (roots at 10% and 20%)
    const multi = calculateIrrDetailed([-100, 230, -132]);
    expect(multi.status).toBe('ok');
    expect(multi.irrPct).toBe(10);
    expect(multi.rootsPct).toEqual([10, 20]);
    // Gap 5: Explicit failure reason differentiation & P2-4 critical quadratic/cubic boundaries
    expect(calculateIrrDetailed([100, 200]).status).toBe('no_sign_change');
    expect(calculateIrrDetailed([-1, 200]).status).toBe('out_of_range');
    expect(calculateIrrDetailed([-1000, 100, -1000]).status).toBe('no_real_root');

    // P2-4: Discriminant = -400 (no real root) MUST return null, NOT 10%
    const nearZeroNoRoot = calculateIrrDetailed([-10000, 22000, -12100.01]);
    expect(nearZeroNoRoot.irrPct).toBeNull();
    expect(nearZeroNoRoot.status).toBe('no_real_root');
    expect(nearZeroNoRoot.rootsPct).toEqual([]);

    // P2-4: Discriminant = +400 (two close roots 9.90% & 10.10%) MUST isolate BOTH roots accurately
    const closeTwoRoots = calculateIrrDetailed([-10000, 22000, -12099.99]);
    expect(closeTwoRoots.status).toBe('ok');
    expect(closeTwoRoots.irrPct).toBe(9.9);
    expect(closeTwoRoots.rootsPct).toEqual([9.9, 10.1]);

    // P2-4: Cubic polynomial (1 - 0.5x)*(-10000 + 22000x - 12099.99x^2) => roots at x=2 (r=-50%), 9.90%, and 10.10%
    const cubicClose = calculateIrrDetailed([-10000, 27000, -23099.99, 6049.995]);
    expect(cubicClose.status).toBe('ok');
    expect(cubicClose.rootsPct).toEqual([9.9, 10.1, -50]);

    // P2-4: Cubic polynomial (1 - 0.5x)*(-10000 + 22000x - 12100.01x^2) => ONLY -50% real root (no bogus 10%)
    const cubicNoNearTen = calculateIrrDetailed([-10000, 27000, -23100.01, 6050.005]);
    expect(cubicNoNearTen.status).toBe('ok');
    expect(cubicNoNearTen.irrPct).toBe(-50);
    expect(cubicNoNearTen.rootsPct).toEqual([-50]);

    // Round-4 P2: Strictly negative cubic P(x) = -0.1(x-2000)^2(x+1) - 0.01 => no real root (must NOT report -99.95%)
    const cubicStrictlyNeg = calculateIrrDetailed([-400000.01, -399600, 399.9, -0.1]);
    expect(cubicStrictlyNeg.irrPct).toBeNull();
    expect(cubicStrictlyNeg.status).toBe('no_real_root');
    expect(cubicStrictlyNeg.rootsPct).toEqual([]);

    // Verify full 3-year business case entry also produces irrPct: null for the exact same cashflows
    const cubicBizCase = calculateBusinessCaseFinancials({
      discountRatePct: 10,
      rdCapexK: 400000.01,
      rdOpexK: 0,
      yearlyPlan: [
        { year: 1, units: 0, asp: 0, unitCost: 0, opexK: 399600 },
        { year: 2, units: 399.9, asp: 1000, unitCost: 0, opexK: 0 },
        { year: 3, units: 0, asp: 0, unitCost: 0, opexK: 0.1 },
      ],
    });
    expect(cubicBizCase.irrPct).toBeNull();

    // Round-5 P2: Exact BigInt square-free + exact sign evaluation eliminates BOTH false positive roots AND missed double roots!
    // 1) [-4000, 800000, -39597000, -40401000.01] = -1000(201x-2)^2(x+1) - 0.01x^3 < 0 for all x > 0 => MUST be null (not 9950%)
    const cubicNegLarge = calculateIrrDetailed([-4000, 800000, -39597000, -40401000.01]);
    expect(cubicNegLarge.irrPct).toBeNull();
    expect(cubicNegLarge.status).toBe('no_real_root');
    expect(cubicNegLarge.rootsPct).toEqual([]);

    // 2) [-400000, -399600, 399.90, -0.10] = -0.1(x-2000)^2(x+1) => true double root at x=2000 (r = -99.95%)!
    const cubicTrueDouble = calculateIrrDetailed([-400000, -399600, 399.9, -0.1]);
    expect(cubicTrueDouble.status).toBe('ok');
    expect(cubicTrueDouble.irrPct).toBe(-99.95);
    expect(cubicTrueDouble.rootsPct).toEqual([-99.95]);

    // 3) Sparse degree-12 -(10x-1)^2(x+1) - 0.01x^12 < 0 for all x > 0 => MUST be null (not 900%)
    const sparseDeg12 = calculateBusinessCaseFinancials({
      discountRatePct: 10,
      rdCapexK: 1,
      rdOpexK: 0,
      yearlyPlan: [
        { year: 1, units: 19, asp: 1000, unitCost: 0, opexK: 0 },
        { year: 2, units: 0, asp: 0, unitCost: 0, opexK: 80 },
        { year: 3, units: 0, asp: 0, unitCost: 0, opexK: 100 },
        { year: 12, units: 0, asp: 0, unitCost: 0, opexK: 0.01 },
      ],
    });
    expect(sparseDeg12.irrPct).toBeNull();

    // P2-1: Zero initial investment with Year-1 deficit -10 and Year-2 inflow +20 => 18 months
    expect(calculatePaybackMonths(0, [-10, 20])).toBe(18);
    expect(calculatePaybackMonths(0, [100, 200])).toBe(0);
    expect(calculatePaybackMonths(0, [0, 0])).toBeNull();

    // P1-4: Lossless ASP (9.994) produces identical 999.40 before & after recomputation
    const first = calculateBusinessCaseFinancials({
      discountRatePct: 10,
      rdCapexK: 100,
      rdOpexK: 0,
      yearlyPlan: [{ year: 1, units: 100_000, asp: 9.994, unitCost: 0, opexK: 0 }],
    });
    expect(first.yearlyPlan[0]!.asp).toBe(9.994);
    expect(first.yearlyPlan[0]!.revenueK).toBe(999.4);

    const recomputed = calculateBusinessCaseFinancials({
      discountRatePct: 10,
      rdCapexK: 100,
      rdOpexK: 0,
      yearlyPlan: first.yearlyPlan,
    });
    expect(recomputed.yearlyPlan[0]!.revenueK).toBe(999.4);
    expect(recomputed.npvK).toBe(first.npvK);
  });
});

describe('Fail-Closed 401/403 Read+Write RBAC, De-identified Audit & Freeze Guard (P1-4/P1-6/P2-2)', () => {
  it('blocks roleless users, DB-lookup errors, and engineering roles on financial endpoints (403 FORBIDDEN_FINANCIAL_ACCESS) while enforcing strict financial freeze without root/rd_builder bypass', async () => {
    const db = createMockDb();
    await db.getCollection('rolesUsers').model.create({ userId: 10, roleName: 'planning_editor' });
    await db.getCollection('rolesUsers').model.create({ userId: 11, roleName: 'finance_viewer' });
    await db.getCollection('rolesUsers').model.create({ userId: 12, roleName: 'rd_member' });
    await db.getCollection('rolesUsers').model.create({ userId: 13, roleName: 'rd_viewer' });
    await db.getCollection('rolesUsers').model.create({ userId: 15, roleName: 'root' });
    await db.getCollection('rolesUsers').model.create({ userId: 20, roleName: 'planning_admin' });
    await db.getCollection('rolesUsers').model.create({ userId: 21, roleName: 'rd_builder' });
    await db.getCollection('rd_projects').model.create({ id: 101, work_item_id: 'WI-101', name: '测量成像项目', status: 'open' });
    const actions = createCommercialLoopActions(db as any);

    // 401 for unauthenticated & guest
    const unauthCtx = makeCtx({ user: null });
    await actions.businessCasesList(unauthCtx, async () => {});
    expect(unauthCtx.status).toBe(401);

    // P1-6: Authenticated user with NO DB roles gets 403 on ALL 5 read actions (ignoring X-Role spoofing)
    for (const readAction of [
      'businessCasesList',
      'businessCaseGet',
      'businessCaseCompare',
      'roadmapDepsList',
      'plrList',
    ] as const) {
      const ctx = makeCtx({
        user: { id: 999, nickname: '匿名测试' },
        headers: { 'x-role': 'admin' },
        currentRole: 'admin',
        query: { id: '1', project_code: 'X' },
      });
      await actions[readAction](ctx, async () => {});
      expect(ctx.status, `${readAction} must reject roleless user with 403`).toBe(403);
    }

    // Wave 1B: Engineering roles (rd_member, rd_viewer, rd_builder) MUST get 403 FORBIDDEN_FINANCIAL_ACCESS on financial endpoints,
    // while non-financial roadmapDepsList stays 200!
    for (const engUid of [12, 13, 21]) {
      const bcCtx = makeCtx({ user: { id: engUid } });
      await actions.businessCasesList(bcCtx, async () => {});
      expect(bcCtx.status).toBe(403);
      expect(bcCtx.body.error.code).toBe('FORBIDDEN_FINANCIAL_ACCESS');

      const plrCtx = makeCtx({ user: { id: engUid } });
      await actions.plrList(plrCtx, async () => {});
      expect(plrCtx.status).toBe(403);
      expect(plrCtx.body.error.code).toBe('FORBIDDEN_FINANCIAL_ACCESS');

      const rmCtx = makeCtx({ user: { id: engUid } });
      await actions.roadmapDepsList(rmCtx, async () => {});
      expect(rmCtx.status).toBe(200);
    }

    // P1-6: DB role lookup error fails closed with 403 on read endpoints
    const failingDb = createMockDb({ failRoleLookup: true });
    const failingActions = createCommercialLoopActions(failingDb as any);
    const errReadCtx = makeCtx({ user: { id: 10, nickname: 'PDT经理' } });
    await failingActions.businessCasesList(errReadCtx, async () => {});
    expect(errReadCtx.status).toBe(403);

    // finance_viewer can read (200) but cannot write (403)
    const viewerRead = makeCtx({ user: { id: 11, nickname: '观察者' } });
    await actions.businessCasesList(viewerRead, async () => {});
    expect(viewerRead.status).toBe(200);

    // P1-6: De-identified created_by_name (never persists raw personal nickname/username/email)
    // P1-4: Title-only update preserves 999.40 revenue losslessly
    const createCtx = makeCtx({
      user: { id: 10, nickname: '个人实名测试', username: 'user@example.com' },
      body: {
        project_id: 101,
        project_code: 'DEMO-PREC',
        product_line: '测量成像',
        title: '初始标题',
        scenario: 'base',
        discount_rate_pct: 10,
        rd_capex_k: 100,
        rd_opex_k: 0,
        yearly_plan_json: [{ year: 1, units: 100_000, asp: 9.994, unitCost: 0, opexK: 0 }],
      },
    });
    await actions.businessCaseCreate(createCtx, async () => {});
    expect(createCtx.status).toBe(201);
    const created = createCtx.body.data;
    expect(created.created_by_name).toBe('PDT经理');
    expect(created.yearly_plan_json[0].revenueK).toBe(999.4);

    const titleUpdateCtx = makeCtx({
      user: { id: 10 },
      body: { id: created.id, title: '修订标题', lock_version: 1 },
    });
    await actions.businessCaseUpdate(titleUpdateCtx, async () => {});
    expect(titleUpdateCtx.status).toBe(200);
    expect(titleUpdateCtx.body.data.yearly_plan_json[0].revenueK).toBe(999.4);
    expect(titleUpdateCtx.body.data.npv_k).toBe(created.npv_k);

    // P2-2: Strict freeze guard — `root` and `rd_builder` without freeze governance role get 403
    for (const deniedFreezeUid of [15, 21]) {
      const denyCtx = makeCtx({
        user: { id: deniedFreezeUid },
        body: { id: created.id, lock_version: 2 },
      });
      await actions.businessCaseFreeze(denyCtx, async () => {});
      expect(denyCtx.status).toBe(403);
      expect(denyCtx.body.error.code).toBe('FORBIDDEN_FINANCIAL_ACCESS');
    }

    // planning_admin freezes cleanly => 200, then update rejected => 409 BUSINESS_CASE_FROZEN
    const adminFreezeCtx = makeCtx({
      user: { id: 20 },
      body: { id: created.id, lock_version: 2 },
    });
    await actions.businessCaseFreeze(adminFreezeCtx, async () => {});
    expect(adminFreezeCtx.status).toBe(200);
    expect(adminFreezeCtx.body.data.status).toBe('baseline_frozen');

    const tamperCtx = makeCtx({
      user: { id: 20 },
      body: { id: created.id, rd_capex_k: 50, lock_version: 3 },
    });
    await actions.businessCaseUpdate(tamperCtx, async () => {});
    expect(tamperCtx.status).toBe(409);
    expect(tamperCtx.body.error.code).toBe('BUSINESS_CASE_FROZEN');
  });
});

describe('Concurrent DAG Lock, Canonical FK & Lag/Type Propagation (P1-1/P1-2/P2-3)', () => {
  it('serializes concurrent opposite edge inserts on an empty graph via pg_advisory_xact_lock and rejects orphan edges on empty rd_projects', async () => {
    // Gap 2: Empty rd_projects table MUST reject orphan dependency edges, business cases & PLRs with 404!
    const emptyProjDb = createMockDb();
    await emptyProjDb.getCollection('rolesUsers').model.create({ userId: 10, roleName: 'planning_editor' });
    const emptyActions = createCommercialLoopActions(emptyProjDb as any);

    const orphanDepCtx = makeCtx({
      user: { id: 10 },
      body: {
        upstream_project_id: 101,
        upstream_milestone: 'TR4',
        downstream_project_id: 102,
        downstream_milestone: 'TR3',
      },
    });
    await emptyActions.roadmapDepCreate(orphanDepCtx, async () => {});
    expect(orphanDepCtx.status).toBe(404);
    expect(orphanDepCtx.body.error.code).toBe('PROJECT_NOT_FOUND');

    const orphanBcCtx = makeCtx({
      user: { id: 10 },
      body: {
        project_id: 101,
        project_code: 'DEMO-ORPHAN',
        product_line: '测量',
        title: '孤儿项目论证',
        rd_capex_k: 100,
        rd_opex_k: 0,
        yearly_plan_json: SAMPLE_YEARLY_PLAN,
      },
    });
    await emptyActions.businessCaseCreate(orphanBcCtx, async () => {});
    expect(orphanBcCtx.status).toBe(404);

    const orphanPlrCtx = makeCtx({
      user: { id: 10 },
      body: {
        project_id: 101,
        review_window: 'day_90',
        planned_revenue_k: 200,
        actual_revenue_k: 200,
        planned_margin_pct: 50,
        actual_margin_pct: 50,
      },
    });
    await emptyActions.plrCreate(orphanPlrCtx, async () => {});
    expect(orphanPlrCtx.status).toBe(404);

    // Concurrent empty-edge-table DAG serialization with valid projects
    const db = createMockDb({ dialect: 'postgres', yieldBeforeDepReadMs: 15 });
    await db.getCollection('rolesUsers').model.create({ userId: 10, roleName: 'planning_editor' });
    await db.getCollection('rd_projects').model.create({ id: 101, work_item_id: 'WI-101', name: 'P101', status: 'open' });
    await db.getCollection('rd_projects').model.create({ id: 102, work_item_id: 'WI-102', name: 'P102', status: 'open' });
    const actions = createCommercialLoopActions(db as any);

    const ctxAB = makeCtx({
      user: { id: 10 },
      body: {
        upstream_project_id: 101,
        upstream_milestone: 'TR4',
        downstream_project_id: 102,
        downstream_milestone: 'TR3',
      },
    });
    const ctxBA = makeCtx({
      user: { id: 10 },
      body: {
        upstream_project_id: 102,
        upstream_milestone: 'TR4',
        downstream_project_id: 101,
        downstream_milestone: 'TR3',
      },
    });

    await Promise.all([
      actions.roadmapDepCreate(ctxAB, async () => {}),
      actions.roadmapDepCreate(ctxBA, async () => {}),
    ]);

    const statuses = [ctxAB.status, ctxBA.status].sort();
    expect(statuses).toEqual([201, 409]);
    const failed = ctxAB.status === 409 ? ctxAB : ctxBA;
    expect(failed.body.error.code).toBe('DEPENDENCY_CYCLE');
    expect(
      db.executedSql.some((s) =>
        s.includes(`pg_advisory_xact_lock(${ROADMAP_DAG_ADVISORY_LOCK_KEY})`),
      ),
    ).toBe(true);
  });

  it('prevents PK vs work_item_id cross-project collision, honors dependency_type, lag_days, and milestone rank', async () => {
    const db = createMockDb();
    await db.getCollection('rolesUsers').model.create({ userId: 10, roleName: 'planning_editor' });
    const actions = createCommercialLoopActions(db as any);

    // P1-2: Project 1 has work_item_id = '2' (collides with Project 2's numeric PK!)
    await db.getCollection('rd_projects').model.create({
      id: 1,
      work_item_id: '2',
      name: '平台项目 Alpha',
      status: 'open',
      overdue_days: 0,
    });
    await db.getCollection('rd_projects').model.create({
      id: 2,
      work_item_id: 'WI-2',
      name: '整机项目 Beta',
      status: 'open',
      overdue_days: 0,
    });
    await db.getCollection('rd_projects').model.create({
      id: 3,
      work_item_id: 'WI-3',
      name: '防爆衍生 Gamma',
      status: 'open',
      overdue_days: 0,
    });

    // Node belongs to Project 1 (project_work_item_id = '2'), NOT Project 2!
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: '2',
      node_key: 'TR4',
      code: 'TR4',
      name: 'TR4 硬件冻结',
      status: 'doing',
      delay_days: 14,
    });
    // Node TR4A on Project 2 (should NOT match upstream_milestone 'TR4')
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'WI-2',
      node_key: 'TR4A',
      code: 'TR4A',
      name: 'TR4A 样机验证',
      status: 'doing',
      delay_days: 20,
    });

    // Edge 1: Project 2 (TR4) -> Project 3 (TR3): MUST get 0 delay (neither Project 1's node nor Project 2's TR4A!)
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: {
          upstream_project_id: 2,
          upstream_milestone: 'TR4',
          downstream_project_id: 3,
          downstream_milestone: 'TR3',
          dependency_type: 'finish_to_start',
        },
      }),
      async () => {},
    );

    // Edge 2: Project 1 (TR4, doing, 14d) -> Project 2 (TR3) with start_to_start => UNBLOCKED (0d)
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: {
          upstream_project_id: 1,
          upstream_milestone: 'TR4',
          downstream_project_id: 2,
          downstream_milestone: 'TR3',
          dependency_type: 'start_to_start',
        },
      }),
      async () => {},
    );

    // Edge 3: Project 1 (TR4, doing, 14d) -> Project 2 (GA 量产) with finish_to_start & lag_days = +5 => 19d!
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: {
          upstream_project_id: 1,
          upstream_milestone: 'TR4',
          downstream_project_id: 2,
          downstream_milestone: 'GA 量产',
          dependency_type: 'finish_to_start',
          lag_days: 5,
        },
      }),
      async () => {},
    );

    // Edge 4: Project 1 (TR4, 14d) -> Project 3 (PVT 试产) with negative buffer lag_days = -20 => absorbed (0d)!
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: {
          upstream_project_id: 1,
          upstream_milestone: 'TR4',
          downstream_project_id: 3,
          downstream_milestone: 'PVT 试产',
          dependency_type: 'cbb_ready',
          lag_days: -20,
        },
      }),
      async () => {},
    );

    const listCtx = makeCtx({ user: { id: 10 } });
    await actions.roadmapDepsList(listCtx, async () => {});
    expect(listCtx.status).toBe(200);
    const alerts = listCtx.body.data.alerts;

    // Edge 1 (P2 TR4 -> P3 TR3): zero cross-project bleed & zero backward propagation from P2 GA (rank 70 > TR4 rank 40)!
    expect(alerts[0].propagated_delay_days).toBe(0);
    expect(alerts[0].redline_alert).toBe(false);
    // Edge 2 (SS on doing node): unblocked => 0d
    expect(alerts[1].propagated_delay_days).toBe(0);
    expect(alerts[1].redline_alert).toBe(false);
    // Edge 3 (FS +5d lag on 14d delay): 19d redline!
    expect(alerts[2].propagated_delay_days).toBe(19);
    expect(alerts[2].redline_alert).toBe(true);
    // Edge 4 (-20d buffer absorbs 14d delay): 0d
    expect(alerts[3].propagated_delay_days).toBe(0);
    expect(alerts[3].redline_alert).toBe(false);

    // P2-3: Non-existent project rejected with 404 when rd_projects is populated, unsafe integer rejected with 400
    const missingProjCtx = makeCtx({
      user: { id: 10 },
      body: {
        upstream_project_id: 9999,
        upstream_milestone: 'TR4',
        downstream_project_id: 2,
        downstream_milestone: 'TR3',
      },
    });
    await actions.roadmapDepCreate(missingProjCtx, async () => {});
    expect(missingProjCtx.status).toBe(404);

    const unsafeIdCtx = makeCtx({
      user: { id: 10 },
      body: {
        upstream_project_id: 9007199254740993,
        upstream_milestone: 'TR4',
        downstream_project_id: 2,
        downstream_milestone: 'TR3',
      },
    });
    await actions.roadmapDepCreate(unsafeIdCtx, async () => {});
    expect(unsafeIdCtx.status).toBe(400);

    // Pure 3-node cycle check
    const pureCycle = detectDependencyCycle(
      [
        { id: 1, upstream_project_id: 1, downstream_project_id: 2, status: 'active' },
        { id: 2, upstream_project_id: 2, downstream_project_id: 3, status: 'active' },
      ],
      { upstream_project_id: 3, downstream_project_id: 1 },
    );
    expect(pureCycle.hasCycle).toBe(true);
    expect(pureCycle.cyclePath).toEqual([3, 1, 2, 3]);
  });

  it('blocks inherited delay across already-started start_to_start nodes and enforces cbb_ready/cert_ready per hop (Gap 3)', async () => {
    const db = createMockDb();
    await db.getCollection('rolesUsers').model.create({ userId: 10, roleName: 'planning_editor' });
    const actions = createCommercialLoopActions(db as any);

    await db.getCollection('rd_projects').model.create({ id: 10, work_item_id: 'WI-A', name: '项目A', status: 'open' });
    await db.getCollection('rd_projects').model.create({ id: 20, work_item_id: 'WI-B', name: '项目B', status: 'open' });
    await db.getCollection('rd_projects').model.create({ id: 30, work_item_id: 'WI-C', name: '项目C', status: 'open' });
    await db.getCollection('rd_projects').model.create({ id: 40, work_item_id: 'WI-D', name: '项目D', status: 'open' });

    // A: TR4 doing +5d delay
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'WI-A',
      node_key: 'TR4',
      code: 'TR4',
      name: 'TR4',
      status: 'doing',
      delay_days: 5,
    });
    // B: TR3 ALREADY STARTED (status: 'doing') => start_to_start to C MUST NOT inherit A's 5d delay!
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'WI-B',
      node_key: 'TR3',
      code: 'TR3',
      name: 'TR3',
      status: 'doing',
      delay_days: 0,
    });
    // B: TR5 finished with explicit cbb_ready: true => cbb_ready to D is satisfied (0d)!
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'WI-B',
      node_key: 'TR5',
      code: 'TR5',
      name: 'TR5',
      status: 'doing',
      delay_days: 3,
      raw_json: { cbb_ready: true },
    });
    // B: TR6 finished yet cert_ready: false => cert_ready to D is NOT satisfied and still transmits inherited 5d delay!
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'WI-B',
      node_key: 'TR6',
      code: 'TR6',
      name: 'TR6',
      status: 'finished',
      delay_days: 0,
      raw_json: { cert_ready: false },
    });

    // Hop 1: A(TR4) -> B(TR3) finish_to_start => +5d redline
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: {
          upstream_project_id: 10,
          upstream_milestone: 'TR4',
          downstream_project_id: 20,
          downstream_milestone: 'TR3',
          dependency_type: 'finish_to_start',
        },
      }),
      async () => {},
    );
    // Hop 2: B(TR3, doing!) -> C(TR3) start_to_start => MUST be 0d (already started!)
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: {
          upstream_project_id: 20,
          upstream_milestone: 'TR3',
          downstream_project_id: 30,
          downstream_milestone: 'TR3',
          dependency_type: 'start_to_start',
        },
      }),
      async () => {},
    );
    // Hop 3: B(TR5, cbb_ready=true) -> D(TR4) cbb_ready => MUST be 0d
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: {
          upstream_project_id: 20,
          upstream_milestone: 'TR5',
          downstream_project_id: 40,
          downstream_milestone: 'TR4',
          dependency_type: 'cbb_ready',
        },
      }),
      async () => {},
    );
    // Hop 4: B(TR6, finished but cert_ready=false) -> D(GA) cert_ready => transmits inherited 5d!
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: {
          upstream_project_id: 20,
          upstream_milestone: 'TR6',
          downstream_project_id: 40,
          downstream_milestone: 'GA',
          dependency_type: 'cert_ready',
        },
      }),
      async () => {},
    );

    const listCtx = makeCtx({ user: { id: 10 } });
    await actions.roadmapDepsList(listCtx, async () => {});
    const alerts = listCtx.body.data.alerts;
    expect(alerts[0].propagated_delay_days).toBe(5);
    expect(alerts[0].redline_alert).toBe(true);
    expect(alerts[1].propagated_delay_days).toBe(0);
    expect(alerts[1].redline_alert).toBe(false);
    expect(alerts[2].propagated_delay_days).toBe(0);
    expect(alerts[2].redline_alert).toBe(false);
    expect(alerts[3].propagated_delay_days).toBe(5);
    expect(alerts[3].redline_alert).toBe(true);
  });

  it('recognizes native IPD node statuses (in_progress, pre_review, done, actual_start) so native projects do not false-alarm (P1-1)', async () => {
    const db = createMockDb();
    await db.getCollection('rolesUsers').model.create({ userId: 10, roleName: 'planning_editor' });
    const actions = createCommercialLoopActions(db as any);

    await db.getCollection('rd_projects').model.create({ id: 50, work_item_id: 'NAT-A', name: '原生项目A', status: 'open' });
    await db.getCollection('rd_projects').model.create({ id: 60, work_item_id: 'NAT-B', name: '原生项目B', status: 'open' });
    await db.getCollection('rd_projects').model.create({ id: 70, work_item_id: 'NAT-C', name: '原生项目C', status: 'open' });

    // A: TR4 in_progress with 5d delay
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'NAT-A',
      node_key: 'TR4',
      code: 'TR4',
      name: 'TR4',
      status: 'in_progress',
      delay_days: 5,
    });
    // B: TR3 in_progress (native started!) + TR4 pre_review (native started!) + TR5 done (native completed!) + TR2 not_started
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'NAT-B',
      node_key: 'TR2',
      code: 'TR2',
      name: 'TR2',
      status: 'not_started',
      delay_days: 0,
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'NAT-B',
      node_key: 'TR3',
      code: 'TR3',
      name: 'TR3',
      status: 'in_progress',
      actual_start: '2026-12-01',
      delay_days: 0,
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'NAT-B',
      node_key: 'TR4',
      code: 'TR4',
      name: 'TR4',
      status: 'pre_review',
      delay_days: 0,
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'NAT-B',
      node_key: 'TR5',
      code: 'TR5',
      name: 'TR5',
      status: 'done',
      actual_end: '2026-12-08',
      delay_days: 0,
    });

    // Edge 0: A(TR4, in_progress, 5d) -> B(TR2) finish_to_start => +5d redline
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: { upstream_project_id: 50, upstream_milestone: 'TR4', downstream_project_id: 60, downstream_milestone: 'TR2', dependency_type: 'finish_to_start' },
      }),
      async () => {},
    );
    // Edge 1: B(TR3, in_progress) -> C(TR3) start_to_start => 0d (native in_progress satisfied!)
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: { upstream_project_id: 60, upstream_milestone: 'TR3', downstream_project_id: 70, downstream_milestone: 'TR3', dependency_type: 'start_to_start' },
      }),
      async () => {},
    );
    // Edge 2: B(TR4, pre_review) -> C(TR4) start_to_start => 0d (native pre_review satisfied!)
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: { upstream_project_id: 60, upstream_milestone: 'TR4', downstream_project_id: 70, downstream_milestone: 'TR4', dependency_type: 'start_to_start' },
      }),
      async () => {},
    );
    // Edge 3: B(TR5, done) -> C(TR5) finish_to_start => 0d (native done satisfied!)
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: { upstream_project_id: 60, upstream_milestone: 'TR5', downstream_project_id: 70, downstream_milestone: 'TR5', dependency_type: 'finish_to_start' },
      }),
      async () => {},
    );
    // Edge 4: B(TR2, not_started) -> C(TR2) start_to_start => +5d redline (not started yet!)
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: { upstream_project_id: 60, upstream_milestone: 'TR2', downstream_project_id: 70, downstream_milestone: 'TR2', dependency_type: 'start_to_start' },
      }),
      async () => {},
    );

    const listCtx = makeCtx({ user: { id: 10 } });
    await actions.roadmapDepsList(listCtx, async () => {});
    const alerts = listCtx.body.data.alerts;
    expect(alerts[0].propagated_delay_days).toBe(5);
    expect(alerts[0].redline_alert).toBe(true);
    expect(alerts[1].propagated_delay_days).toBe(0);
    expect(alerts[1].redline_alert).toBe(false);
    expect(alerts[2].propagated_delay_days).toBe(0);
    expect(alerts[2].redline_alert).toBe(false);
    expect(alerts[3].propagated_delay_days).toBe(0);
    expect(alerts[3].redline_alert).toBe(false);
    expect(alerts[4].propagated_delay_days).toBe(5);
    expect(alerts[4].redline_alert).toBe(true);
  });

  it('gives explicit non-completed status strict precedence over leftover historical actual_end on reopened nodes (Round-4 P1)', async () => {
    const db = createMockDb();
    await db.getCollection('rolesUsers').model.create({ userId: 10, roleName: 'planning_editor' });
    const actions = createCommercialLoopActions(db as any);

    await db.getCollection('rd_projects').model.create({ id: 80, work_item_id: 'REOPEN-A', name: '重开上游A', status: 'open' });
    await db.getCollection('rd_projects').model.create({ id: 81, work_item_id: 'REOPEN-B', name: '重开中游B', status: 'open' });
    await db.getCollection('rd_projects').model.create({ id: 82, work_item_id: 'REOPEN-C', name: '重开下游C', status: 'open' });

    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'REOPEN-A',
      node_key: 'TR4',
      code: 'TR4',
      name: 'TR4',
      status: 'in_progress',
      delay_days: 5,
    });
    // B's TR3 was reopened to in_progress while retaining historical actual_end!
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'REOPEN-B',
      node_key: 'TR3',
      code: 'TR3',
      name: 'TR3',
      status: 'in_progress',
      actual_start: '2026-12-01',
      actual_end: '2026-12-08',
      delay_days: 0,
    });
    // B's TR4 was reopened to pre_review with leftover actual_end
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'REOPEN-B',
      node_key: 'TR4',
      code: 'TR4',
      name: 'TR4',
      status: 'pre_review',
      actual_end: '2026-12-08',
      delay_days: 0,
    });

    // Edge 0: A(TR4, 5d) -> B(TR3) finish_to_start => +5d
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: { upstream_project_id: 80, upstream_milestone: 'TR4', downstream_project_id: 81, downstream_milestone: 'TR3', dependency_type: 'finish_to_start' },
      }),
      async () => {},
    );
    // Edge 1: B(TR3, reopened in_progress + leftover actual_end) -> C(TR3) finish_to_start => MUST propagate 5d!
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: { upstream_project_id: 81, upstream_milestone: 'TR3', downstream_project_id: 82, downstream_milestone: 'TR3', dependency_type: 'finish_to_start' },
      }),
      async () => {},
    );
    // Edge 2: B(TR4, reopened pre_review + leftover actual_end) -> C(TR4) cbb_ready => MUST propagate 5d!
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: { upstream_project_id: 81, upstream_milestone: 'TR4', downstream_project_id: 82, downstream_milestone: 'TR4', dependency_type: 'cbb_ready' },
      }),
      async () => {},
    );
    // Edge 3: B(TR3, reopened in_progress) -> C(TR5) start_to_start => 0d (already started)
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: { upstream_project_id: 81, upstream_milestone: 'TR3', downstream_project_id: 82, downstream_milestone: 'TR5', dependency_type: 'start_to_start' },
      }),
      async () => {},
    );

    const listCtx = makeCtx({ user: { id: 10 } });
    await actions.roadmapDepsList(listCtx, async () => {});
    const alerts = listCtx.body.data.alerts;
    expect(alerts[0].propagated_delay_days).toBe(5);
    expect(alerts[1].propagated_delay_days).toBe(5);
    expect(alerts[1].redline_alert).toBe(true);
    expect(alerts[2].propagated_delay_days).toBe(5);
    expect(alerts[2].redline_alert).toBe(true);
    expect(alerts[3].propagated_delay_days).toBe(0);
    expect(alerts[3].redline_alert).toBe(false);
  });

  it('distinguishes post-start blocked (has actual_start -> SS=0) from pre-start blocked (no actual_start -> SS propagates) (Round-5 P1)', async () => {
    const db = createMockDb();
    await db.getCollection('rolesUsers').model.create({ userId: 10, roleName: 'planning_editor' });
    const actions = createCommercialLoopActions(db as any);

    await db.getCollection('rd_projects').model.create({ id: 90, work_item_id: 'BLK-A', name: '阻塞上游A', status: 'open' });
    await db.getCollection('rd_projects').model.create({ id: 91, work_item_id: 'BLK-B', name: '阻塞中游B', status: 'open' });
    await db.getCollection('rd_projects').model.create({ id: 92, work_item_id: 'BLK-C', name: '阻塞下游C', status: 'open' });

    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'BLK-A',
      node_key: 'TR4',
      code: 'TR4',
      name: 'TR4',
      status: 'in_progress',
      delay_days: 5,
    });
    // B's TR3 transitioned in_progress -> blocked while retaining actual_start (post-start blocked!)
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'BLK-B',
      node_key: 'TR3',
      code: 'TR3',
      name: 'TR3',
      status: 'blocked',
      actual_start: '2026-12-01',
      actual_end: '2026-12-08',
      delay_days: 0,
    });
    // B's TR4 is pre-start blocked (NO actual_start)
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'BLK-B',
      node_key: 'TR4',
      code: 'TR4',
      name: 'TR4',
      status: 'blocked',
      delay_days: 0,
    });

    // Edge 0: A(TR4, 5d) -> B(TR3) finish_to_start => +5d
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: { upstream_project_id: 90, upstream_milestone: 'TR4', downstream_project_id: 91, downstream_milestone: 'TR3', dependency_type: 'finish_to_start' },
      }),
      async () => {},
    );
    // Edge 1: B(TR3, post-start blocked with actual_start) -> C(TR3) start_to_start => MUST be 0d!
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: { upstream_project_id: 91, upstream_milestone: 'TR3', downstream_project_id: 92, downstream_milestone: 'TR3', dependency_type: 'start_to_start' },
      }),
      async () => {},
    );
    // Edge 2: B(TR3, post-start blocked) -> C(TR4) finish_to_start => MUST still propagate +5d!
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: { upstream_project_id: 91, upstream_milestone: 'TR3', downstream_project_id: 92, downstream_milestone: 'TR4', dependency_type: 'finish_to_start' },
      }),
      async () => {},
    );
    // Edge 3: B(TR4, pre-start blocked WITHOUT actual_start) -> C(TR5) start_to_start => MUST propagate +5d!
    await actions.roadmapDepCreate(
      makeCtx({
        user: { id: 10 },
        body: { upstream_project_id: 91, upstream_milestone: 'TR4', downstream_project_id: 92, downstream_milestone: 'TR5', dependency_type: 'start_to_start' },
      }),
      async () => {},
    );

    const listCtx = makeCtx({ user: { id: 10 } });
    await actions.roadmapDepsList(listCtx, async () => {});
    const alerts = listCtx.body.data.alerts;
    expect(alerts[0].propagated_delay_days).toBe(5);
    expect(alerts[1].propagated_delay_days).toBe(0);
    expect(alerts[1].redline_alert).toBe(false);
    expect(alerts[2].propagated_delay_days).toBe(5);
    expect(alerts[2].redline_alert).toBe(true);
    expect(alerts[3].propagated_delay_days).toBe(5);
    expect(alerts[3].redline_alert).toBe(true);
  });
});

describe('PLR Project Ownership, Rebind Refresh & Strict Action Item Validation (P1-5/P1-6)', () => {
  it('blocks cross-project/missing business_case_id, blocks BC reassignment when referenced by PLR, refreshes snapshot on rebind, and strips PII in action item id', async () => {
    const db = createMockDb();
    await db.getCollection('rolesUsers').model.create({ userId: 10, roleName: 'planning_editor' });
    await db.getCollection('rd_projects').model.create({ id: 301, work_item_id: 'WI-301', name: '测量301', status: 'open' });
    await db.getCollection('rd_projects').model.create({ id: 302, work_item_id: 'WI-302', name: '气体302', status: 'open' });
    const actions = createCommercialLoopActions(db as any);

    // Project 301 Base (Year 1 rev = 1000k => day_90 = 250k) & Bull (Year 1 rev = 2000k => day_90 = 500k)
    const bc301BaseCtx = makeCtx({
      user: { id: 10 },
      body: {
        project_id: 301,
        project_code: 'DEMO-301',
        product_line: '测量检漏',
        title: '301 Base',
        scenario: 'base',
        rd_capex_k: 400,
        rd_opex_k: 200,
        yearly_plan_json: SAMPLE_YEARLY_PLAN,
      },
    });
    await actions.businessCaseCreate(bc301BaseCtx, async () => {});
    const bc301Base = bc301BaseCtx.body.data;

    const bc301BullCtx = makeCtx({
      user: { id: 10 },
      body: {
        project_id: 301,
        project_code: 'DEMO-301',
        product_line: '测量检漏',
        title: '301 Bull',
        scenario: 'bull',
        rd_capex_k: 400,
        rd_opex_k: 200,
        yearly_plan_json: SAMPLE_YEARLY_PLAN.map((r) => ({ ...r, units: r.units * 2 })),
      },
    });
    await actions.businessCaseCreate(bc301BullCtx, async () => {});
    const bc301Bull = bc301BullCtx.body.data;

    // Project 302 business case
    const bc302Ctx = makeCtx({
      user: { id: 10 },
      body: {
        project_id: 302,
        project_code: 'DEMO-302',
        product_line: '气体检测',
        title: '302 Base',
        scenario: 'base',
        rd_capex_k: 300,
        rd_opex_k: 100,
        yearly_plan_json: SAMPLE_YEARLY_PLAN,
      },
    });
    await actions.businessCaseCreate(bc302Ctx, async () => {});
    const bc302 = bc302Ctx.body.data;

    // P1-5: Create PLR for Project 301 referencing Project 302's business_case_id => 409 BUSINESS_CASE_PROJECT_MISMATCH
    const crossCreateCtx = makeCtx({
      user: { id: 10 },
      body: {
        project_id: 301,
        business_case_id: bc302.id,
        review_window: 'day_90',
        actual_revenue_k: 300,
        actual_margin_pct: 60,
      },
    });
    await actions.plrCreate(crossCreateCtx, async () => {});
    expect(crossCreateCtx.status).toBe(409);
    expect(crossCreateCtx.body.error.code).toBe('BUSINESS_CASE_PROJECT_MISMATCH');

    // P1-6 & Gap 4: Reject pure-digit phone/numeric id, embedded mobile PII id, email id & invalid calendar dueDate
    for (const badId of [('1' + '3'.repeat(10)), '123456', 'act-' + ('1' + '3'.repeat(10)), 'bad role@example.org']) {
      const badActionIdCtx = makeCtx({
        user: { id: 10 },
        body: {
          project_id: 301,
          business_case_id: bc301Base.id,
          review_window: 'day_90',
          actual_revenue_k: 300,
          actual_margin_pct: 60,
          action_items_json: [{ id: badId, title: '测试', ownerRole: 'PDT经理', status: 'open' }],
        },
      });
      await actions.plrCreate(badActionIdCtx, async () => {});
      expect(badActionIdCtx.status, `action item id "${badId}" must be rejected with 400`).toBe(400);
    }

    const badDateCtx = makeCtx({
      user: { id: 10 },
      body: {
        project_id: 301,
        business_case_id: bc301Base.id,
        review_window: 'day_90',
        actual_revenue_k: 300,
        actual_margin_pct: 60,
        action_items_json: [{ id: 'act-1', title: '测试', ownerRole: 'PDT经理', dueDate: '2026-02-31', status: 'open' }],
      },
    });
    await actions.plrCreate(badDateCtx, async () => {});
    expect(badDateCtx.status).toBe(400);

    // Valid PLR create bound to bc301Base (planned_revenue_k = 250, actual = 300 => +20% exceeded)
    const okPlrCtx = makeCtx({
      user: { id: 10 },
      body: {
        project_id: 301,
        business_case_id: bc301Base.id,
        review_window: 'day_90',
        actual_revenue_k: 300,
        actual_margin_pct: 61,
        lessons_learned_md: '首批交付顺利',
        action_items_json: [{ id: 'act-1', title: '扩充产线夹具', ownerRole: '测试负责人', dueDate: '2026-12-31', status: 'open' }],
      },
    });
    await actions.plrCreate(okPlrCtx, async () => {});
    expect(okPlrCtx.status).toBe(201);
    const plr = okPlrCtx.body.data;
    expect(plr.planned_revenue_k).toBe(250);
    expect(plr.variance_pct).toBe(20);
    expect(plr.verdict).toBe('exceeded');

    // Gap 1: Reassigning bc301Base.project_id to 302 (or null) while referenced by Project 301's PLR MUST return 409!
    const moveBcCtx = makeCtx({
      user: { id: 10 },
      body: { id: bc301Base.id, project_id: 302, lock_version: 1 },
    });
    await actions.businessCaseUpdate(moveBcCtx, async () => {});
    expect(moveBcCtx.status).toBe(409);
    expect(moveBcCtx.body.error.code).toBe('BUSINESS_CASE_REFERENCED_BY_PLR');

    const unbindBcCtx = makeCtx({
      user: { id: 10 },
      body: { id: bc301Base.id, project_id: null, lock_version: 1 },
    });
    await actions.businessCaseUpdate(unbindBcCtx, async () => {});
    expect(unbindBcCtx.status).toBe(409);
    expect(unbindBcCtx.body.error.code).toBe('BUSINESS_CASE_REFERENCED_BY_PLR');

    // P1-5: Update PLR to non-existent business_case_id => 404
    const missingBindCtx = makeCtx({
      user: { id: 10 },
      body: { id: plr.id, business_case_id: 99999, lock_version: 1 },
    });
    await actions.plrUpdate(missingBindCtx, async () => {});
    expect(missingBindCtx.status).toBe(404);

    // P1-5: Update PLR to another project's business_case_id => 409
    const crossBindCtx = makeCtx({
      user: { id: 10 },
      body: { id: plr.id, business_case_id: bc302.id, lock_version: 1 },
    });
    await actions.plrUpdate(crossBindCtx, async () => {});
    expect(crossBindCtx.status).toBe(409);

    // P1-5: Rebind PLR to same-project Bull business case => planned_revenue_k refreshes to 500, variance becomes -40% (pivot_needed)!
    const rebindCtx = makeCtx({
      user: { id: 10 },
      body: { id: plr.id, business_case_id: bc301Bull.id, lock_version: 1 },
    });
    await actions.plrUpdate(rebindCtx, async () => {});
    expect(rebindCtx.status).toBe(200);
    expect(rebindCtx.body.data.business_case_id).toBe(bc301Bull.id);
    expect(rebindCtx.body.data.planned_revenue_k).toBe(500);
    expect(rebindCtx.body.data.variance_pct).toBe(-40);
    expect(rebindCtx.body.data.verdict).toBe('pivot_needed');
  });

  it('serializes concurrent plrCreate and businessCaseUpdate project_id reassignment via shared FOR UPDATE lock (P1-2)', async () => {
    const db = createMockDb({ yieldBeforePlrCreateMs: 20 });
    await db.getCollection('rolesUsers').model.create({ userId: 10, roleName: 'planning_editor' });
    await db.getCollection('rd_projects').model.create({ id: 401, work_item_id: 'WI-401', name: 'P401', status: 'open' });
    await db.getCollection('rd_projects').model.create({ id: 402, work_item_id: 'WI-402', name: 'P402', status: 'open' });
    const actions = createCommercialLoopActions(db as any);

    const bcCtx = makeCtx({
      user: { id: 10 },
      body: {
        project_id: 401,
        project_code: 'DEMO-RACE-401',
        product_line: '测量成像',
        title: '并发改挂测试论证',
        scenario: 'base',
        rd_capex_k: 300,
        rd_opex_k: 100,
        yearly_plan_json: SAMPLE_YEARLY_PLAN,
      },
    });
    await actions.businessCaseCreate(bcCtx, async () => {});
    const bc = bcCtx.body.data;

    // Launch plrCreate (for Project 401 referencing bc.id) and businessCaseUpdate (moving bc.id to Project 402) concurrently
    const plrCtx = makeCtx({
      user: { id: 10 },
      body: {
        project_id: 401,
        business_case_id: bc.id,
        review_window: 'day_90',
        actual_revenue_k: 260,
        actual_margin_pct: 60,
      },
    });
    const moveBcCtx = makeCtx({
      user: { id: 10 },
      body: { id: bc.id, project_id: 402, lock_version: 1 },
    });

    await Promise.all([
      actions.plrCreate(plrCtx, async () => {}),
      actions.businessCaseUpdate(moveBcCtx, async () => {}),
    ]);

    // Exactly one succeeds (201 or 200), the other MUST fail with 409 — NEVER both committed with cross-project dirty state!
    const okCount = (plrCtx.status === 201 ? 1 : 0) + (moveBcCtx.status === 200 ? 1 : 0);
    const conflictCount = (plrCtx.status === 409 ? 1 : 0) + (moveBcCtx.status === 409 ? 1 : 0);
    expect(okCount).toBe(1);
    expect(conflictCount).toBe(1);

    // Verify rd_business_cases FOR UPDATE lock was acquired by both services
    const bcRowLocks = db.lockCalls.filter(
      (c) => c.table === 'rd_business_cases' && c.op === 'findOne' && c.lock === 'UPDATE',
    );
    expect(bcRowLocks.length).toBeGreaterThanOrEqual(2);

    // Verify final DB invariant: no PLR ever references a business case belonging to a different project!
    const storedPlrs = await db.getCollection('rd_post_launch_reviews').model.findAll({});
    const storedBc = await db.getCollection('rd_business_cases').model.findOne({ where: { id: bc.id } });
    for (const p of storedPlrs) {
      if (p.business_case_id === bc.id) {
        expect(p.project_id).toBe(storedBc.project_id);
      }
    }
  });
});
