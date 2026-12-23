import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  assertBaselineSnapshotImmutable,
  buildCapacityBaselineDdlStatements,
  CAPACITY_BASELINE_ACTION_NAMES,
  CAPACITY_BASELINE_COLLECTIONS,
  CAPACITY_BASELINE_INDEX_NAMES,
  CAPACITY_BASELINE_RESTRICTED_REST_COLLECTION_NAMES,
  CAPACITY_BASELINE_WRITE_ROLES,
  CapacityBaselineError,
  compareProjectAgainstBaseline,
  createCapacityBaselineActions,
  ensureCapacityBaselineTables,
  freezeProjectBaseline,
  getCapacityHeatmap,
  listProjectBaselines,
  parsePositiveBigIntId,
  registerCapacityBaselineCollections,
  RESTRICTED_REST_COLLECTION_NAMES,
  upsertCapacityBudget,
} from '../src/server/capacity-baseline/index';
import { CAPACITY_DEPT_CODES } from '../src/shared/capacity-baseline/index';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (typeof v === 'boolean') {
      if (Boolean(row[k]) !== v) return false;
    } else if (String(row[k]) !== String(v)) {
      return false;
    }
  }
  return true;
}

function createInMemoryCapacityDb(options: {
  dialect?: string;
  withTransaction?: boolean;
  withRolesUsersCollection?: boolean;
  throwOnRolesQuery?: boolean;
  usersFallbackRoles?: Record<string, string[]>;
  onBeforeBudgetUpdate?: () => Promise<void>;
} = {}) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  let autoId = 1;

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
        if (name === 'rolesUsers' && options.throwOnRolesQuery) {
          throw new Error('DB rolesUsers query failed');
        }
        return getRows()
          .filter((r) => matchesWhere(r, opts.where))
          .map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        if (name === 'rd_dept_capacity_budgets') {
          if (
            getRows().some(
              (r) =>
                r.dept_code === values.dept_code && r.year_month === values.year_month,
            )
          ) {
            const err = new Error('duplicate key value violates unique constraint "uq_rd_cap_dept_ym"');
            (err as any).code = '23505';
            throw err;
          }
        }
        if (name === 'rd_project_schedule_baselines') {
          if (
            getRows().some(
              (r) =>
                String(r.project_id) === String(values.project_id) &&
                String(r.baseline_tag) === String(values.baseline_tag),
            )
          ) {
            const err = new Error(
              'duplicate key value violates unique constraint "uq_rd_sched_bl_proj_tag"',
            );
            (err as any).code = '23505';
            throw err;
          }
          if (
            Boolean(values.is_active) &&
            getRows().some(
              (r) =>
                String(r.project_id) === String(values.project_id) && Boolean(r.is_active),
            )
          ) {
            const err = new Error(
              'duplicate key value violates unique constraint "idx_rd_sched_bl_active_proj"',
            );
            (err as any).code = '23505';
            throw err;
          }
        }
        const now = new Date();
        const row = {
          id: values.id ?? autoId++,
          createdAt: now,
          updatedAt: now,
          ...structuredClone(values),
        };
        getRows().push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        if (name === 'rd_dept_capacity_budgets' && options.onBeforeBudgetUpdate) {
          await options.onBeforeBudgetUpdate();
        }
        let count = 0;
        const rows = getRows();
        for (let i = 0; i < rows.length; i++) {
          if (matchesWhere(rows[i]!, opts.where)) {
            // Simulate PostgreSQL trg_rd_sched_bl_immutable trigger
            if (name === 'rd_project_schedule_baselines') {
              const keys = Object.keys(values);
              const onlyDeactivate =
                keys.length === 1 &&
                keys[0] === 'is_active' &&
                Boolean(rows[i]!.is_active) === true &&
                values.is_active === false;
              if (!onlyDeactivate) {
                const err = new Error(
                  'rd_project_schedule_baselines snapshot content is immutable',
                );
                (err as any).code = '42501';
                throw err;
              }
            }
            rows[i] = { ...rows[i]!, ...structuredClone(values), updatedAt: new Date() };
            count++;
          }
        }
        return [count];
      },
      async destroy() {
        if (name === 'rd_project_schedule_baselines') {
          const err = new Error('rd_project_schedule_baselines rows are immutable and cannot be deleted');
          (err as any).code = '42501';
          throw err;
        }
        return 0;
      },
    };
  }

  const queryMock = vi.fn(async () => [[], 0]);
  const sequelize: Record<string, any> = {
    getDialect: () => options.dialect ?? 'memory',
    query: queryMock,
  };
  if (options.withTransaction !== false) {
    sequelize.transaction = async <T>(cb: (tx: unknown) => Promise<T>) => cb({ id: 'tx-1' });
  }

  const db: any = {
    sequelize,
    collection(def: any) {
      const col = { name: def.name, def, model: makeModel(def.name) };
      collections.set(def.name, col);
      if (!tables.has(def.name)) tables.set(def.name, []);
      return col;
    },
    getCollection(name: string) {
      return collections.get(name);
    },
    getRepository(name: string) {
      if (name === 'rolesUsers' && options.withRolesUsersCollection === false) {
        return null;
      }
      if (name === 'users' && options.usersFallbackRoles) {
        return {
          async findOne(opts: { filterByTk?: string | number }) {
            const key = String(opts.filterByTk ?? '');
            const roles = options.usersFallbackRoles?.[key];
            if (!roles) return null;
            return { id: key, roles: roles.map((r) => ({ name: r })) };
          },
        };
      }
      return null;
    },
    _rows(name: string) {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    },
    _queryMock: queryMock,
  };

  registerCapacityBaselineCollections(db);
  for (const name of ['rd_projects', 'rd_workflow_nodes', 'rd_ipd_timesheets', 'rd_ipd_tasks']) {
    db.collection({ name });
  }
  if (options.withRolesUsersCollection !== false) {
    db.collection({ name: 'rolesUsers' });
  }

  return db;
}

function makeActionCtx(params: {
  db: any;
  user?: Record<string, any> | null;
  currentRole?: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
  body?: Record<string, unknown>;
}) {
  return {
    db: params.db,
    headers: params.headers ?? {},
    state: {
      ...(params.user !== undefined ? { currentUser: params.user } : {}),
      ...(params.currentRole ? { currentRole: params.currentRole } : {}),
    },
    request: {
      headers: params.headers ?? {},
      query: params.query ?? {},
      body: params.body ?? {},
    },
    action: {
      params: {
        ...(params.query ?? {}),
        values: params.body,
      },
    },
    status: 200,
    body: undefined as any,
    withoutDataWrapping: false,
  } as any;
}

describe('DDL, Foreign Key, Trigger, Index Limits & REST Alias', () => {
  it('enforces <= 60 byte index names, partial unique active index, immutable trigger, schema-safe FK, and REST alias', async () => {
    for (const idxName of CAPACITY_BASELINE_INDEX_NAMES) {
      expect(Buffer.byteLength(idxName, 'utf8')).toBeLessThanOrEqual(60);
    }
    expect(CAPACITY_BASELINE_COLLECTIONS).toHaveLength(2);
    expect(CAPACITY_BASELINE_RESTRICTED_REST_COLLECTION_NAMES).toEqual([
      'rd_dept_capacity_budgets',
      'rd_project_schedule_baselines',
    ]);
    expect(RESTRICTED_REST_COLLECTION_NAMES).toBe(
      CAPACITY_BASELINE_RESTRICTED_REST_COLLECTION_NAMES,
    );

    const ddl = buildCapacityBaselineDdlStatements().join('\n');
    expect(ddl).toContain('"project_id" BIGINT NOT NULL');
    expect(ddl).toContain('"frozen_by_user_id" BIGINT NOT NULL');
    expect(ddl).toContain('idx_rd_sched_bl_active_proj');
    expect(ddl).toContain('WHERE "is_active" = TRUE');
    expect(ddl).toContain('fk_rd_sched_bl_project_id');
    expect(ddl).toContain('current_schema()');
    expect(ddl).toContain('fn_rd_sched_bl_immutable');
    expect(ddl).toContain('trg_rd_sched_bl_immutable');
    expect(ddl).toContain('NEW."createdAt" IS NOT DISTINCT FROM OLD."createdAt"');
    expect(ddl).toContain("to_jsonb(NEW) - ARRAY['is_active', 'updated_at', 'updatedAt']");

    const memDb = createInMemoryCapacityDb({ dialect: 'sqlite' });
    expect((await ensureCapacityBaselineTables(memDb)).executed).toBe(0);

    // Idempotent twice on postgres
    const pgDb = createInMemoryCapacityDb({ dialect: 'postgres' });
    const first = await ensureCapacityBaselineTables(pgDb);
    const second = await ensureCapacityBaselineTables(pgDb);
    expect(first.executed).toBe(buildCapacityBaselineDdlStatements().length);
    expect(second.executed).toBe(first.executed);
    expect(pgDb._queryMock).toHaveBeenCalledTimes(first.executed * 2);
  });

  it('validates BIGINT/safe-integer IDs strictly and rejects overflow instead of falling back to 0', () => {
    expect(parsePositiveBigIntId(42, '项目 ID')).toBe(42);
    expect(parsePositiveBigIntId('2001', '用户 ID')).toBe(2001);
    expect(parsePositiveBigIntId('9007199254740993', '用户 ID')).toBe('9007199254740993');

    for (const bad of [0, -5, '0', '-10', 'abc', 1.5, Number.MAX_SAFE_INTEGER + 1, '9223372036854775808', '']) {
      expect(() => parsePositiveBigIntId(bad, '用户 ID')).toThrow(CapacityBaselineError);
    }
  });
});

describe('Strict DB Fail-Closed RBAC & Zero-PII Runtime Titles', () => {
  let db: any;
  let actions: ReturnType<typeof createCapacityBaselineActions>;

  beforeEach(() => {
    db = createInMemoryCapacityDb();
    actions = createCapacityBaselineActions({ db });
    db._rows('rd_projects').push({
      id: 10,
      work_item_id: 'PRJ-2026-01',
      name: '工业测试设备二代',
      stage: '开发',
      is_test: false,
    });
    db._rows('rd_workflow_nodes').push({
      id: 101,
      project_work_item_id: 'PRJ-2026-01',
      node_key: 'pdcp_gate',
      code: 'PDCP',
      name: 'PDCP 计划评审',
      stage_label: '计划',
      status: 'doing',
      planned_end: '2026-06-30',
      delay_days: 0,
    });
    db._rows('rolesUsers').push(
      { userId: 1001, roleName: 'rd_member' },
      { userId: 1002, roleName: 'root' },
      { userId: 2001, roleName: 'pmo' },
      { user_id: 2002, role_name: 'rd_builder' },
    );
  });

  it('tightens write whitelist strictly to rd_builder/admin/pmo/rd_pmo (excluding root) and rejects 401 for unauth/guest', async () => {
    expect([...CAPACITY_BASELINE_WRITE_ROLES]).toEqual(['rd_builder', 'admin', 'pmo', 'rd_pmo']);

    for (const actionName of CAPACITY_BASELINE_ACTION_NAMES) {
      const unauthCtx = makeActionCtx({ db, user: null });
      await actions[actionName](unauthCtx, async () => {});
      expect(unauthCtx.status).toBe(401);

      const guestCtx = makeActionCtx({
        db,
        user: { id: 'guest', username: 'anonymous', isGuest: true },
      });
      await actions[actionName](guestCtx, async () => {});
      expect(guestCtx.status).toBe(401);
    }

    // root role MUST be rejected (403) on write actions
    const rootCtx = makeActionCtx({
      db,
      user: { id: 1002, nickname: '超管' },
      body: { deptCode: 'hardware', yearMonth: '2026-06', headcountFte: 3, availableHours: 504 },
    });
    await actions.capacityBudgetUpsert(rootCtx, async () => {});
    expect(rootCtx.status).toBe(403);
  });

  it('fails closed (403) when DB role store is missing or throws, ignoring session currentUser.roles and X-Role', async () => {
    // 1. rd_member with spoofed X-Role & currentUser.roles -> 403
    const spoofCtx = makeActionCtx({
      db,
      user: { id: 1001, nickname: '成员甲', roles: ['admin', 'pmo'] },
      currentRole: 'admin',
      headers: { 'x-role': 'admin' },
      body: { deptCode: 'hardware', yearMonth: '2026-06', headcountFte: 5, availableHours: 840 },
    });
    await actions.capacityBudgetUpsert(spoofCtx, async () => {});
    expect(spoofCtx.status).toBe(403);

    // 2. Missing DB role repositories completely -> MUST NOT fall back to currentUser.roles
    const noRoleDb = createInMemoryCapacityDb({ withRolesUsersCollection: false });
    const noRoleActions = createCapacityBaselineActions({ db: noRoleDb });
    const noRoleCtx = makeActionCtx({
      db: noRoleDb,
      user: { id: 2001, roles: ['admin', 'pmo', 'rd_builder'] },
      body: { deptCode: 'measurement', yearMonth: '2026-06', headcountFte: 3, availableHours: 504 },
    });
    await noRoleActions.capacityBudgetUpsert(noRoleCtx, async () => {});
    expect(noRoleCtx.status).toBe(403);

    // 3. DB rolesUsers throws -> fail-closed 403 even with session roles
    const errRoleDb = createInMemoryCapacityDb({ throwOnRolesQuery: true });
    const errRoleActions = createCapacityBaselineActions({ db: errRoleDb });
    const errRoleCtx = makeActionCtx({
      db: errRoleDb,
      user: { id: 2001, roles: ['pmo'] },
      body: { deptCode: 'measurement', yearMonth: '2026-06', headcountFte: 3, availableHours: 504 },
    });
    await errRoleActions.capacityBudgetUpsert(errRoleCtx, async () => {});
    expect(errRoleCtx.status).toBe(403);
  });

  it('stores and returns only canonical role titles (never OIDC nickname real names) while keeping numeric user_id', async () => {
    const pmoCtx = makeActionCtx({
      db,
      user: { id: 2001, nickname: 'OIDC实名展示名', email: 'placeholder@example.com' },
      body: { deptCode: 'measurement', yearMonth: '2026-06', headcountFte: 3, availableHours: 504 },
    });
    await actions.capacityBudgetUpsert(pmoCtx, async () => {});
    expect(pmoCtx.status).toBe(200);
    expect(pmoCtx.body.data.updatedByName).toBe('PMO管理员');
    expect(pmoCtx.body.data.updatedByName).not.toContain('OIDC实名');

    const builderCtx = makeActionCtx({
      db,
      user: { id: 2002, nickname: 'OIDC真实姓名' },
      body: { projectId: 10, gateCode: 'PDCP', notes: 'PDCP 决策评审冻结' },
    });
    await actions.scheduleBaselineFreeze(builderCtx, async () => {});
    expect(builderCtx.status).toBe(201);
    expect(builderCtx.body.data.frozenByName).toBe('研发项目经理');
    expect(builderCtx.body.data.frozenByUserId).toBe('2002');
    expect(builderCtx.body.data.frozenByName).not.toContain('OIDC真实');

    // Users repo fallback for admin
    const fallbackDb = createInMemoryCapacityDb({
      withRolesUsersCollection: false,
      usersFallbackRoles: { '3001': ['admin'] },
    });
    const fallbackActions = createCapacityBaselineActions({ db: fallbackDb });
    const adminCtx = makeActionCtx({
      db: fallbackDb,
      user: { id: 3001, nickname: '管理员个人姓名' },
      body: { deptCode: 'software', yearMonth: '2026-06', headcountFte: 6, availableHours: 1008 },
    });
    await fallbackActions.capacityBudgetUpsert(adminCtx, async () => {});
    expect(adminCtx.status).toBe(200);
    expect(adminCtx.body.data.updatedByName).toBe('系统管理员');
  });
});

describe('Capacity Heatmap Precision (>105% Unrounded) & Concurrent CAS', () => {
  it('classifies 104%/105% as NOT overloaded and 105.01% as 1 overloaded cell using unrounded math', async () => {
    const db = createInMemoryCapacityDb();
    const actor = { userId: '2001', name: 'PMO管理员', roles: ['pmo'] };

    db._rows('rd_projects').push(
      { id: 1, work_item_id: 'P-DEMO5106', name: 'DEMO5106 测试设备' },
      { id: 2, work_item_id: 'P-DEMO5103', name: 'DEMO5103 防爆型' },
    );

    await upsertCapacityBudget(db, { deptCode: 'measurement', yearMonth: '2026-06', headcountFte: 2, availableHours: 200 }, actor);
    await upsertCapacityBudget(db, { deptCode: 'hardware', yearMonth: '2026-06', headcountFte: 2, availableHours: 200 }, actor);
    await upsertCapacityBudget(db, { deptCode: 'embedded', yearMonth: '2026-06', headcountFte: 2, availableHours: 200 }, actor);
    await upsertCapacityBudget(db, { deptCode: 'software', yearMonth: '2026-06', headcountFte: 2, availableHours: 200 }, actor);

    // Exact boundary cases:
    // measurement: 100/200 = 50% (under_70)
    // hardware: 208/200 = 104% (tight_95_105, NOT overloaded)
    // embedded: 210/200 = 105% (tight_95_105, NOT overloaded)
    // software: 210.02/200 = 105.01% (overloaded_gt105, IS overloaded even though roundTo1 = 105!)
    // pm_pmo: unconfigured (availableHours=0) with demand 64h -> zero-division safe
    db._rows('rd_ipd_timesheets').push(
      { entry_date: '2026-06-03', project_id: 'P-DEMO5106', project_name: 'DEMO5106 测试设备', department: '测量组', total_hours: 100 },
      { entry_date: '2026-06-05', project_id: 'P-DEMO5106', project_name: 'DEMO5106 测试设备', department: '硬件组', total_hours: 208 },
      { entry_date: '2026-06-08', project_id: 'P-DEMO5106', project_name: 'DEMO5106 测试设备', department: '嵌入式组', total_hours: 170 },
      { entry_date: '2026-06-10', project_id: 'P-DEMO5106', project_name: 'DEMO5106 测试设备', department: '软件与算法组', total_hours: 170.02 },
      { entry_date: '2026-06-12', project_id: 'P-DEMO5106', project_name: 'DEMO5106 测试设备', department: 'PMO', total_hours: 64 },
    );

    db._rows('rd_ipd_tasks').push(
      { id: 1, project_id: 'P-DEMO5103', status: 'in_progress', owner_role: '嵌入式工程师', planned_start: '2026-06-15', planned_end: '2026-06-19' }, // +40h => 210h (105%)
      { id: 2, project_id: 'P-DEMO5103', status: 'todo', owner_role: '软件工程师', planned_start: '2026-06-15', planned_end: '2026-06-19' }, // +40h => 210.02h (105.01%)
      { id: 3, project_id: 'P-DEMO5106', status: 'done', owner_role: '测量工程师', planned_start: '2026-06-15', planned_end: '2026-06-19' },
    );

    const res = await getCapacityHeatmap(db, { startMonth: '2026-06', months: 6 });
    expect(res.departments).toHaveLength(CAPACITY_DEPT_CODES.length);

    const cellOf = (dept: string) =>
      res.departments.find((d) => d.deptCode === dept)!.cells.find((c) => c.yearMonth === '2026-06')!;

    expect(cellOf('measurement')).toMatchObject({ utilizationPct: 50, band: 'under_70', isOverloaded: false });
    expect(cellOf('hardware')).toMatchObject({ utilizationPct: 104, band: 'tight_95_105', isOverloaded: false });
    expect(cellOf('embedded')).toMatchObject({ utilizationPct: 105, band: 'tight_95_105', isOverloaded: false });
    expect(cellOf('software')).toMatchObject({ utilizationPct: 105, band: 'overloaded_gt105', isOverloaded: true });

    expect(res.summary.overloadedCells).toBe(1);
    expect(res.summary.severeOverloadedCells).toBe(1);
    expect(res.summary.peakCell?.deptCode).toBe('software');

    // Unconfigured cell zero-division check
    expect(cellOf('pm_pmo').utilizationPct).toBeNull();
    expect(JSON.stringify(res)).not.toContain('NaN');
    expect(JSON.stringify(res)).not.toContain('Infinity');
  });

  it('rejects concurrent budget CAS conflict with 409 when affectedRows === 0', async () => {
    let arrived = 0;
    let releaseBarrier!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });

    const db = createInMemoryCapacityDb({
      onBeforeBudgetUpdate: async () => {
        arrived += 1;
        if (arrived === 2) {
          releaseBarrier();
        } else {
          await barrier;
        }
      },
    });
    const actor = { userId: '2001', name: 'PMO管理员', roles: ['pmo'] };

    // Seed initial version 1 (no update hook fired on create)
    await upsertCapacityBudget(
      db,
      { deptCode: 'measurement', yearMonth: '2026-06', headcountFte: 2, availableHours: 336 },
      actor,
    );

    // Two concurrent requests both read lock_version=1 before either runs update
    const results = await Promise.allSettled([
      upsertCapacityBudget(
        db,
        { deptCode: 'measurement', yearMonth: '2026-06', headcountFte: 3, availableHours: 504, lockVersion: 1 },
        actor,
      ),
      upsertCapacityBudget(
        db,
        { deptCode: 'measurement', yearMonth: '2026-06', headcountFte: 4, availableHours: 672, lockVersion: 1 },
        actor,
      ),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toMatchObject({ status: 409, code: 'CAPACITY_VERSION_CONFLICT' });
  });
});

describe('Baseline Freeze Concurrency, Immutability & Feishu Synced Dates', () => {
  it('fails closed when DB transaction is unavailable, serializes concurrent freezes to 1 active row, and enforces PG lock & trigger', async () => {
    const actor = { userId: '2001', name: 'PMO管理员', roles: ['pmo'] };

    // 1. Fail-closed when db.sequelize.transaction is missing
    const noTxDb = createInMemoryCapacityDb({ withTransaction: false });
    noTxDb._rows('rd_projects').push({ id: 42, work_item_id: 'P-42', name: '测试项目', stage: '开发' });
    noTxDb._rows('rd_workflow_nodes').push({
      id: 1, project_work_item_id: 'P-42', node_key: 'tr3', code: 'TR3', name: 'TR3', planned_end: '2026-06-10',
    });
    await expect(
      freezeProjectBaseline(noTxDb, { projectId: 42, gateCode: 'PDCP' }, actor),
    ).rejects.toMatchObject({ status: 503, code: 'TRANSACTION_UNAVAILABLE' });
    expect(noTxDb._rows('rd_project_schedule_baselines')).toHaveLength(0);

    // 2. Concurrent freeze on PG dialect: acquires pg_advisory_xact_lock and leaves strictly 1 active baseline
    const pgDb = createInMemoryCapacityDb({ dialect: 'postgres' });
    pgDb._rows('rd_projects').push({ id: 42, work_item_id: 'P-42', name: '并发项目', stage: '开发' });
    pgDb._rows('rd_workflow_nodes').push({
      id: 1, project_work_item_id: 'P-42', node_key: 'tr3', code: 'TR3', name: 'TR3', planned_end: '2026-06-10',
    });

    const [r1, r2] = await Promise.all([
      freezeProjectBaseline(pgDb, { projectId: 42, gateCode: 'PDCP', baselineTag: 'PDCP-BL1' }, actor),
      freezeProjectBaseline(pgDb, { projectId: 42, gateCode: 'PDCP', baselineTag: 'PDCP-BL2' }, actor),
    ]);
    expect(r1.baselineTag).toBe('PDCP-BL1');
    expect(r2.baselineTag).toBe('PDCP-BL2');

    const rows = pgDb._rows('rd_project_schedule_baselines');
    const activeRows = rows.filter((r: any) => Boolean(r.is_active));
    expect(rows).toHaveLength(2);
    expect(activeRows).toHaveLength(1);
    expect(activeRows[0].baseline_tag).toBe('PDCP-BL2');
    expect(pgDb._queryMock).toHaveBeenCalledWith(
      expect.stringContaining('pg_advisory_xact_lock'),
      expect.objectContaining({ transaction: expect.anything() }),
    );

    // 3. Immutability trigger rejects content mutation, createdAt tampering & delete
    const blCol = pgDb.getCollection('rd_project_schedule_baselines');
    await expect(
      blCol.model.update({ notes: 'tampered' }, { where: { id: rows[0].id } }),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      blCol.model.update({ createdAt: new Date(0) }, { where: { id: rows[0].id } }),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(blCol.model.destroy({ where: { id: rows[0].id } })).rejects.toMatchObject({
      code: '42501',
    });
    expect(() => assertBaselineSnapshotImmutable(rows[0].id)).toThrow(CapacityBaselineError);
  });

  it('preserves adjacent >MAX_SAFE_INTEGER BIGINT project IDs without truncating 9007199254740993 to 9007199254740992', async () => {
    const db = createInMemoryCapacityDb();
    const actions = createCapacityBaselineActions({ db });
    const actor = { userId: '2001', name: 'PMO管理员', roles: ['pmo'] };

    db._rows('rolesUsers').push({ userId: 2001, roleName: 'pmo' });
    db._rows('rd_projects').push(
      { id: '9007199254740992', work_item_id: 'BIG-A', planning_product_code: 'DEMO-A', name: '相邻大整数项目 A', stage: '开发', is_test: false },
      { id: '9007199254740993', work_item_id: 'BIG-B', planning_product_code: 'DEMO-B', name: '相邻大整数项目 B', stage: '开发', is_test: false },
    );
    db._rows('rd_workflow_nodes').push(
      { id: 1, project_work_item_id: 'BIG-A', node_key: 'tr3_a', code: 'TR3-A', name: '项目A节点', planned_end: '2026-06-01', delay_days: 0 },
      { id: 2, project_work_item_id: 'BIG-B', node_key: 'tr3_b', code: 'TR3-B', name: '项目B节点', planned_end: '2026-06-20', delay_days: 0 },
    );

    // 1. Unsafe JS number (> Number.MAX_SAFE_INTEGER) MUST be rejected with 400
    await expect(
      freezeProjectBaseline(db, { projectId: 9007199254740992, gateCode: 'PDCP' }, actor),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_BASELINE_REQUEST' });

    // 2. Exact decimal string '9007199254740993' MUST freeze to Project B, NEVER Project A
    const frozen = await freezeProjectBaseline(
      db,
      { projectId: '9007199254740993', gateCode: 'PDCP' },
      actor,
    );
    expect(frozen.projectId).toBe('9007199254740993');
    expect(frozen.projectCode).toBe('DEMO-B');
    expect(frozen.milestones[0]?.nodeCode).toBe('TR3-B');

    const storedRows = db._rows('rd_project_schedule_baselines');
    expect(storedRows).toHaveLength(1);
    expect(String(storedRows[0]!.project_id)).toBe('9007199254740993');

    // 3. List & compare preserve exact decimal string IDs via service and action query params
    const listB = await listProjectBaselines(db, { projectId: '9007199254740993' });
    expect(listB.total).toBe(1);
    expect(listB.items[0]!.projectId).toBe('9007199254740993');
    expect(listB.projects.map((p) => p.projectId)).toEqual([
      '9007199254740992',
      '9007199254740993',
    ]);

    const listA = await listProjectBaselines(db, { projectId: '9007199254740992' });
    expect(listA.total).toBe(0);

    const cmpCtx = makeActionCtx({
      db,
      user: { id: 2001 },
      query: { projectId: '9007199254740993' },
    });
    await actions.scheduleBaselineCompare(cmpCtx, async () => {});
    expect(cmpCtx.status).toBe(200);
    expect(cmpCtx.body.data.project.projectId).toBe('9007199254740993');
    expect(cmpCtx.body.data.baseline.projectId).toBe('9007199254740993');
    expect(cmpCtx.body.data.nodes[0].nodeCode).toBe('TR3-B');

    // 4. Server actions MUST reject unsafe JS numbers (e.g. 9007199254740992 / 1e20) BEFORE stringifying
    const unsafeCompareCtx = makeActionCtx({
      db,
      user: { id: 2001 },
      query: { projectId: '9007199254740993' },
    });
    unsafeCompareCtx.action.params.baselineId = 9007199254740992;
    await actions.scheduleBaselineCompare(unsafeCompareCtx, async () => {});
    expect(unsafeCompareCtx.status).toBe(400);
    expect(unsafeCompareCtx.body.code).toBe('INVALID_BIGINT_ID');

    const unsafeListCtx = makeActionCtx({ db, user: { id: 2001 } });
    unsafeListCtx.action.params.projectId = 1e20;
    await actions.scheduleBaselinesList(unsafeListCtx, async () => {});
    expect(unsafeListCtx.status).toBe(400);
    expect(unsafeListCtx.body.code).toBe('INVALID_BIGINT_ID');
  });

  it('reads Feishu/Meegle synced raw_json.ef and raw_json.af (ISO & timestamps) and computes exact delay and hidden slip', async () => {
    const db = createInMemoryCapacityDb();
    const actor = { userId: '2001', name: 'PMO管理员', roles: ['pmo'] };

    db._rows('rd_projects').push({
      id: 77,
      work_item_id: 'MEEGLE-77',
      planning_product_code: 'DEMO-M77',
      name: '飞书同步图像项目',
      stage: '开发',
      is_test: false,
    });

    // Native planned_end/actual_end are NULL (exact production Feishu sync schema!)
    db._rows('rd_workflow_nodes').push(
      {
        id: 1,
        project_work_item_id: 'MEEGLE-77',
        node_key: 'feishu_tr3',
        code: 'TR3',
        name: 'TR3 概要设计',
        stage_label: '计划',
        status: 'doing',
        planned_end: null,
        actual_end: null,
        delay_days: 0,
        raw_json: { k: 'feishu_tr3', ef: '2026-06-10', af: null, dl: 0 },
      },
      {
        id: 2,
        project_work_item_id: 'MEEGLE-77',
        node_key: 'feishu_tr4',
        code: 'TR4',
        name: 'TR4 原型机评审',
        stage_label: '开发',
        status: 'not_started',
        planned_end: null,
        actual_end: null,
        delay_days: 0,
        // Epoch milliseconds for 2026-07-01T00:00:00Z
        raw_json: { k: 'feishu_tr4', ef: Date.UTC(2026, 6, 1), af: null, dl: 0 },
      },
    );

    const bl1 = await freezeProjectBaseline(db, { projectId: 77, gateCode: 'PDCP' }, actor);
    expect(bl1.milestones[0]!.baselinePlannedEnd).toBe('2026-06-10');
    expect(bl1.milestones[1]!.baselinePlannedEnd).toBe('2026-07-01');

    // Simulate Feishu sync update:
    // - TR3 finished 3 days late via raw_json.af (epoch seconds for 2026-06-13T00:00:00Z)
    // - TR4 quietly re-planned +10 days via raw_json.ef ('2026-07-11') while dl=0 -> hidden slip
    const nodes = db._rows('rd_workflow_nodes');
    nodes[0].status = 'finished';
    nodes[0].raw_json = { k: 'feishu_tr3', ef: '2026-06-10', af: Math.floor(Date.UTC(2026, 5, 13) / 1000), dl: 3 };
    nodes[1].raw_json = { k: 'feishu_tr4', ef: '2026-07-11', af: null, dl: 0 };

    const cmp = await compareProjectAgainstBaseline(db, { projectId: 77 });
    const tr3 = cmp.nodes.find((n) => n.nodeCode === 'TR3')!;
    const tr4 = cmp.nodes.find((n) => n.nodeCode === 'TR4')!;

    expect(tr3.slipDays).toBe(3);
    expect(tr3.actualEnd).toBe('2026-06-13');
    expect(tr3.varianceStatus).toBe('delayed');

    expect(tr4.slipDays).toBe(10);
    expect(tr4.currentPlannedEnd).toBe('2026-07-11');
    expect(tr4.isHiddenSlip).toBe(true);
    expect(tr4.varianceStatus).toBe('hidden_slip');

    expect(cmp.summary.hasHiddenSlipAlert).toBe(true);
    expect(cmp.summary.maxSlipDays).toBe(10);

    // Reject invalid actor userId (overflow / non-numeric) rather than writing 0
    await expect(
      freezeProjectBaseline(
        db,
        { projectId: 77, gateCode: 'PDCP', baselineTag: 'PDCP-BAD-UID' },
        { userId: '99999999999999999999', name: 'PMO管理员', roles: ['pmo'] },
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_BIGINT_ID' });
  });
});
