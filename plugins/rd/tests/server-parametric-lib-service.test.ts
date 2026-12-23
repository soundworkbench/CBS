import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  __resetBatchAutoParseFlightLockForTests,
  batchAutoParseSapParts,
  createParametricLibActions,
  PARAMETRIC_LIB_ACTION_NAMES,
  registerParametricLibCollections,
  sanitizeParametricActorName,
  savePartParametricValues,
  searchPartsByParams,
  seedParametricTemplates, CATEGORY_SEEDS, PARAM_TEMPLATE_SEEDS,
} from '../src/server/parametric-lib/index';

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

function createMockDb(options: {
  dialect?: 'postgres' | 'sqlite';
  userRoles?: Array<{ userId: number | string; roleName: string }>;
  usersFallbackRoles?: Record<string, string[]>;
  omitRolesCollection?: boolean;
  plmParts?: Array<Record<string, any>>;
  pgQueryHandler?: (sql: string, bind?: unknown[]) => [any[], unknown];
} = {}) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const executedSql: Array<{ sql: string; bind?: unknown[] }> = [];
  const lockCalls: Array<{ table: string; op: string; lock: unknown }> = [];
  let autoId = 1;

  if (options.userRoles) {
    tables.set('rolesUsers', options.userRoles.map((r) => ({ ...r })));
  }
  if (options.plmParts) {
    tables.set('rd_plm_parts', options.plmParts.map((p, idx) => ({ id: idx + 1, ...p })));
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
        if (opts.lock) lockCalls.push({ table: name, op: 'findAll', lock: opts.lock });
        let rows = getRows().filter((r) => matchesWhere(r, opts.where));
        if (Array.isArray(opts.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of opts.order) {
              const av = a[field];
              const bv = b[field];
              const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (av === bv) continue;
              if (av === undefined || av === null) return 1 * mult;
              if (bv === undefined || bv === null) return -1 * mult;
              return (av > bv ? 1 : -1) * mult;
            }
            return 0;
          });
        }
        if (typeof opts.offset === 'number' && opts.offset > 0) rows = rows.slice(opts.offset);
        if (typeof opts.limit === 'number' && opts.limit >= 0) rows = rows.slice(0, opts.limit);
        return rows.map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        if (opts.lock) lockCalls.push({ table: name, op: 'findOne', lock: opts.lock });
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        if (name === 'rd_plm_part_params') {
          const dup = getRows().find(
            (r) => r.sap_code === values.sap_code && r.param_key === values.param_key,
          );
          if (dup) {
            const err: any = new Error('duplicate key value violates unique constraint uq_rd_part_param_code_key');
            err.code = '23505';
            throw err;
          }
        }
        const now = new Date('2026-12-10T05:00:00.000Z');
        const row = { id: autoId++, createdAt: now, updatedAt: now, ...structuredClone(values) };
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
    };
  }

  const db: any = {
    getCollection(name: string) {
      if (name === 'rolesUsers' && options.omitRolesCollection) return undefined;
      if (collections.has(name)) return collections.get(name);
      if (tables.has(name)) {
        const col = { name, model: makeModel(name) };
        collections.set(name, col);
        return col;
      }
      return undefined;
    },
    collection(def: any) {
      const col = { ...def, model: makeModel(def.name) };
      collections.set(def.name, col);
      return col;
    },
    getRepository(name: string) {
      if (name === 'users' && options.usersFallbackRoles) {
        return {
          async findOne(opts: { filterByTk: string | number }) {
            const roles = options.usersFallbackRoles?.[String(opts.filterByTk)] ?? [];
            return { id: opts.filterByTk, roles: roles.map((r) => ({ name: r })) };
          },
        };
      }
      if (name === 'rolesUsers' && options.userRoles && !options.omitRolesCollection) {
        return {
          async find(opts: { filter?: { userId?: string | number } }) {
            return (options.userRoles ?? []).filter(
              (r) => String(r.userId) === String(opts.filter?.userId),
            );
          },
        };
      }
      return undefined;
    },
    sequelize: {
      getDialect: () => options.dialect ?? 'sqlite',
      async query(sql: string, opts?: { bind?: unknown[] }) {
        executedSql.push({ sql, bind: opts?.bind });
        if (options.pgQueryHandler) return options.pgQueryHandler(sql, opts?.bind);
        return [[], undefined];
      },
      async transaction(fn: (tx: unknown) => Promise<any>) {
        return fn({ LOCK: { UPDATE: 'UPDATE' } });
      },
    },
    _tables: tables,
    _executedSql: executedSql,
    _lockCalls: lockCalls,
  };

  tables.set('rd_plm_categories', CATEGORY_SEEDS.map(c => ({ id: autoId++, ...structuredClone(c) })));
  tables.set('rd_plm_param_templates', PARAM_TEMPLATE_SEEDS.map(t => ({ id: autoId++, lock_version: 1, ...structuredClone(t) })));
  registerParametricLibCollections(db);
  return db;
}

function makeActionCtx(
  db: any,
  opts: {
    user?: Record<string, any> | null;
    headers?: Record<string, string>;
    query?: Record<string, string>;
    body?: Record<string, unknown>;
    currentRole?: string;
  } = {},
) {
  return {
    db,
    state: { currentUser: opts.user ?? undefined, currentRole: opts.currentRole },
    headers: opts.headers ?? {},
    request: { headers: opts.headers ?? {}, query: opts.query ?? {}, body: opts.body ?? {} },
    action: { params: { ...(opts.query ?? {}), values: opts.body } },
    status: 200,
    body: undefined as any,
  };
}

beforeEach(() => {
  __resetBatchAutoParseFlightLockForTests();
});

describe('Parametric Lib — Service Concurrency, Range Search & Batch Auto-Parse', () => {
  const adminActor = { userId: '10', numericUserId: 10, name: 'PLM管理员', roles: ['plm_admin'] };
  const engActor = { userId: '20', numericUserId: 20, name: '硬件工程师', roles: ['rd_engineer'] };

  it('saves part params with FOR UPDATE + CAS lock_version and rejects stale/first-create conflicts with 409', async () => {
    const db = createMockDb({
      plmParts: [{ sap_code: 'ROH-R001', name: '贴片电阻 0805 47kΩ ±1%' }],
    });
    const saved = await savePartParametricValues(
      db,
      {
        sap_code: 'ROH-R001',
        category_code: 'resistor_smd',
        params: [
          { param_key: 'resistance_ohm', raw_display_value: '47kΩ' },
          { param_key: 'package_case', raw_display_value: '0805' },
        ],
      },
      engActor,
    );
    expect(saved.saved_count).toBe(2);
    expect(db._lockCalls.some((c: any) => c.table === 'rd_plm_part_params' && c.lock === 'UPDATE')).toBe(
      true,
    );
    expect(saved.params.find((p) => p.param_key === 'resistance_ohm')?.numeric_base_value).toBe(47000);

    const updated = await savePartParametricValues(
      db,
      {
        sap_code: 'ROH-R001',
        category_code: 'resistor_smd',
        params: [{ param_key: 'resistance_ohm', raw_display_value: '51kΩ', expected_lock_version: 1 }],
      },
      engActor,
    );
    expect(updated.params[0]!.lock_version).toBe(2);

    // Stale lock_version=1 -> 409
    await expect(
      savePartParametricValues(
        db,
        {
          sap_code: 'ROH-R001',
          category_code: 'resistor_smd',
          params: [{ param_key: 'resistance_ohm', raw_display_value: '68kΩ', expected_lock_version: 1 }],
        },
        engActor,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'LOCK_VERSION_CONFLICT' });

    // First-create collision omitting expected_lock_version -> 409
    await expect(
      savePartParametricValues(
        db,
        {
          sap_code: 'ROH-R001',
          category_code: 'resistor_smd',
          params: [{ param_key: 'resistance_ohm', raw_display_value: '100kΩ' }],
        },
        engActor,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'LOCK_VERSION_CONFLICT' });

    // Providing expected_lock_version for non-existent row -> 409
    await expect(
      savePartParametricValues(
        db,
        {
          sap_code: 'ROH-R001',
          category_code: 'resistor_smd',
          params: [{ param_key: 'power_w', raw_display_value: '1/8W', expected_lock_version: 1 }],
        },
        engActor,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'LOCK_VERSION_CONFLICT' });

    // Cross-dimension validation on save -> 400
    await expect(
      savePartParametricValues(
        db,
        {
          sap_code: 'ROH-R002',
          category_code: 'resistor_smd',
          params: [{ param_key: 'resistance_ohm', raw_display_value: '10V' }],
        },
        engActor,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_SI_VALUE' });

    await expect(
      savePartParametricValues(
        db,
        {
          sap_code: 'ROH-XTAL1',
          category_code: 'crystal_osc',
          params: [{ param_key: 'freq_tolerance_ppm', raw_display_value: '25ppm/℃' }],
        },
        engActor,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_SI_VALUE' });

    // Fail-closed when transaction capability is missing -> 500
    const noTxDb = createMockDb();
    noTxDb.sequelize = { getDialect: () => 'sqlite' };
    await expect(
      savePartParametricValues(
        noTxDb,
        {
          sap_code: 'ROH-NOTX',
          category_code: 'resistor_smd',
          params: [{ param_key: 'resistance_ohm', raw_display_value: '10kΩ' }],
        },
        engActor,
      ),
    ).rejects.toMatchObject({ status: 500, code: 'TRANSACTION_UNAVAILABLE' });
  });

  it('performs accurate multi-criteria SI range search and blocks SQL injection payloads', async () => {
    const db = createMockDb({
      plmParts: [
        { sap_code: 'ROH-R10K', name: '贴片电阻 0805 10kΩ ±1%', reuse_grade: '优选标准件', lifecycle: '已发布' },
        { sap_code: 'ROH-R47K', name: '贴片电阻 0805 47kΩ ±1%', reuse_grade: 'CBB 复用', lifecycle: '已发布' },
        { sap_code: 'ROH-R6M8', name: '贴片电阻-0805W8F6804T5E-厚声', reuse_grade: '优选标准件', lifecycle: '已发布' },
        { sap_code: 'ROH-R22K-0402', name: '贴片电阻 0402 22kΩ ±1%', reuse_grade: '优选标准件', lifecycle: '已发布' },
      ],
    });
    await batchAutoParseSapParts(db, { mode: 'apply', limit: 100 }, adminActor);

    const searchRes = await searchPartsByParams(db, {
      category_code: 'resistor_smd',
      filters: [
        { param_key: 'resistance_ohm', min: 10000, max: 100000 },
        { param_key: 'package_case', equals: '0805' },
        { param_key: 'tolerance_pct', equals: 1 },
      ],
    });
    expect(searchRes.total).toBe(2);
    expect(searchRes.rows.map((r) => r.sap_code)).toEqual(['ROH-R10K', 'ROH-R47K']);

    const cbbOnly = await searchPartsByParams(db, {
      category_code: 'resistor_smd',
      filters: [{ param_key: 'resistance_ohm', min: '10kΩ', max: '100kΩ' }],
      reuse_grade: 'CBB 复用',
    });
    expect(cbbOnly.rows.map((r) => r.sap_code)).toEqual(['ROH-R47K']);

    await expect(
      searchPartsByParams(db, { category_code: "resistor_smd'; DROP TABLE rd_plm_parts;--" }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      searchPartsByParams(db, {
        category_code: 'resistor_smd',
        filters: [{ param_key: "resistance_ohm' OR '1'='1", min: 1 }],
      }),
    ).rejects.toMatchObject({ status: 400 });

    const pgDb = createMockDb({
      dialect: 'postgres',
      pgQueryHandler: (sql) => (sql.includes('COUNT(*)') ? [[{ total: 0 }], undefined] : [[], undefined]),
    });
    await seedParametricTemplates(pgDb);
    await searchPartsByParams(pgDb, {
      category_code: 'resistor_smd',
      filters: [{ param_key: 'resistance_ohm', min: 10000, max: 100000 }],
      keyword: "'; DROP TABLE rd_plm_part_params;--",
    });
    const countCall = pgDb._executedSql.find((q: any) => q.sql.includes('COUNT(*)'));
    expect(countCall).toBeTruthy();
    expect(countCall.sql).not.toContain('DROP TABLE');
    expect(countCall.bind).toContain(10000);
    expect(countCall.bind).toContain(100000);
  });

  it('matches literal catalog punctuation in both PostgreSQL keyword queries', async () => {
    const db = createMockDb({ dialect: 'postgres' });
    await seedParametricTemplates(db);
    await searchPartsByParams(db, { category_code: 'resistor_smd', keyword: 'R\\A_5%' });
    const queries = db._executedSql.filter((q: { sql: string }) => q.sql.includes(' ILIKE '));
    expect(queries).toHaveLength(2);
    for (const q of queries) expect(q.bind).toContain('%R\\\\A\\_5\\%%');
  });

  it('batch auto-parse protects manual values, uses atomic PG ON CONFLICT, and enforces single-flight lock', async () => {
    const db = createMockDb({
      plmParts: [
        { sap_code: 'ROH-R6M8', name: '贴片电阻-0805W8F6804T5E-厚声' },
        { sap_code: 'ROH-C100N', name: '贴片电容 0402 100nF 16V X7R ±10% 村田' },
      ],
    });

    await savePartParametricValues(
      db,
      {
        sap_code: 'ROH-R6M8',
        category_code: 'resistor_smd',
        params: [{ param_key: 'resistance_ohm', raw_display_value: '6.81MΩ', source: 'manual' }],
      },
      engActor,
    );

    const dryRes = await batchAutoParseSapParts(db, { mode: 'dry_run', limit: 100 }, adminActor);
    expect(dryRes.matched_parts_count).toBe(2);
    expect(dryRes.skipped_manual_count).toBe(1);

    const applyRes = await batchAutoParseSapParts(db, { mode: 'apply', limit: 100 }, adminActor);
    expect(applyRes.skipped_manual_count).toBe(1);
    expect(applyRes.created_params_count).toBeGreaterThanOrEqual(7);

    const storedParams = db._tables.get('rd_plm_part_params') ?? [];
    const manualRow = storedParams.find(
      (r: any) => r.sap_code === 'ROH-R6M8' && r.param_key === 'resistance_ohm',
    );
    expect(manualRow.source).toBe('manual');
    expect(manualRow.raw_display_value).toBe('6.81MΩ');

    await expect(
      batchAutoParseSapParts(db, { mode: 'dry_run', limit: 2001 }, adminActor),
    ).rejects.toMatchObject({ status: 400 });

    // Interleaved manual override during batch UPDATE -> 0-row CAS update never counted as updated
    const raceDb = createMockDb({
      plmParts: [{ sap_code: 'ROH-RACE', name: '贴片电阻-0805W8F6804T5E-厚声' }],
    });
    await batchAutoParseSapParts(raceDb, { mode: 'apply', limit: 10 }, adminActor);
    const paramModel = raceDb.getCollection('rd_plm_part_params').model;
    const origUpdate = paramModel.update.bind(paramModel);
    let intercepted = false;
    paramModel.update = async (values: any, opts: any) => {
      if (!intercepted && opts?.where?.lock_version === 1) {
        intercepted = true;
        const target = (raceDb._tables.get('rd_plm_part_params') ?? []).find(
          (r: any) => r.id === opts.where.id,
        );
        if (target) {
          target.source = 'manual';
          target.raw_display_value = '7.5MΩ';
          target.numeric_base_value = 7500000;
          target.lock_version = 2;
        }
      }
      return origUpdate(values, opts);
    };
    const raceRes = await batchAutoParseSapParts(raceDb, { mode: 'apply', limit: 10 }, adminActor);
    expect(raceRes.skipped_manual_count).toBe(1);
    expect(raceRes.updated_params_count).toBe(3);

    // PG atomic INSERT ON CONFLICT DO NOTHING RETURNING id
    let pgInsertIdx = 0;
    const pgBatchDb = createMockDb({
      dialect: 'postgres',
      plmParts: [{ sap_code: 'ROH-PG-RACE', name: '贴片电阻-0805W8F6804T5E-厚声' }],
      pgQueryHandler: (sql, bind) => {
        if (/INSERT INTO "rd_plm_part_params"/i.test(sql)) {
          expect(sql).toMatch(/ON CONFLICT \("sap_code", "param_key"\) DO NOTHING\s+RETURNING "id"/i);
          pgInsertIdx += 1;
          return bind?.[2] === 'resistance_ohm' ? [[], undefined] : [[{ id: 100 + pgInsertIdx }], undefined];
        }
        return [[], undefined];
      },
    });
    const pgBatchRes = await batchAutoParseSapParts(pgBatchDb, { mode: 'apply', limit: 10 }, adminActor);
    expect(pgBatchRes.created_params_count).toBe(3);
    expect(pgBatchRes.skipped_manual_count).toBe(1);

    // Non-PG fallback per-item isolation on unique conflict
    const isoDb = createMockDb({
      plmParts: [{ sap_code: 'ROH-ISO', name: '贴片电阻-0805W8F6804T5E-厚声' }],
    });
    const isoParamModel = isoDb.getCollection('rd_plm_part_params').model;
    const origCreate = isoParamModel.create.bind(isoParamModel);
    isoParamModel.create = async (values: any, opts: any) => {
      if (values.param_key === 'resistance_ohm') {
        const err: any = new Error('duplicate key value violates unique constraint uq_rd_part_param_code_key');
        err.code = '23505';
        throw err;
      }
      return origCreate(values, opts);
    };
    const isoRes = await batchAutoParseSapParts(isoDb, { mode: 'apply', limit: 10 }, adminActor);
    expect(isoRes.created_params_count).toBe(3);
    expect(isoRes.skipped_manual_count).toBe(1);

    // DB-level pagination probe
    const pagedDb = createMockDb({
      plmParts: [
        { sap_code: 'ROH-P1', name: '贴片电阻 0805 10kΩ ±1%' },
        { sap_code: 'ROH-P2', name: '贴片电阻 0805 20kΩ ±1%' },
        { sap_code: 'ROH-P3', name: '贴片电阻 0805 30kΩ ±1%' },
      ],
    });
    const page1 = await batchAutoParseSapParts(pagedDb, { mode: 'dry_run', limit: 2, offset: 0 }, adminActor);
    expect(page1.scanned_count).toBe(2);
    expect(page1.has_more).toBe(true);
    expect(page1.next_offset).toBe(2);

    // Single-flight lock -> 409
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const origFindAll = db.getCollection('rd_plm_parts').model.findAll;
    db.getCollection('rd_plm_parts').model.findAll = async (...args: any[]) => {
      await gate;
      return origFindAll(...args);
    };

    const p1 = batchAutoParseSapParts(db, { mode: 'dry_run', limit: 10 }, adminActor);
    await new Promise((r) => setTimeout(r, 10));
    await expect(
      batchAutoParseSapParts(db, { mode: 'dry_run', limit: 10 }, adminActor),
    ).rejects.toMatchObject({ status: 409, code: 'BATCH_PARSE_IN_PROGRESS' });
    releaseFirst();
    await p1;
  });
});

describe('Parametric Lib — Actions Fail-Closed DB Auth, RBAC & Zero-PII', () => {
  it('exposes all 13 parametric actions and rejects unauthenticated/guest sessions with 401', async () => {
    expect(PARAMETRIC_LIB_ACTION_NAMES).toHaveLength(13);
    const db = createMockDb();
    const actions = createParametricLibActions(db);

    const ctxUnauth = makeActionCtx(db, { user: null });
    await actions.parametricCategoryTree(ctxUnauth as any, async () => {});
    expect(ctxUnauth.status).toBe(401);

    const ctxGuest = makeActionCtx(db, { user: { id: 'guest', username: 'guest' } });
    await actions.parametricCategoryTree(ctxGuest as any, async () => {});
    expect(ctxGuest.status).toBe(401);
  });

  it('ignores spoofed X-Role / currentRole / user.roles and enforces canonical DB roles with users fallback', async () => {
    const db = createMockDb({
      userRoles: [
        { userId: 101, roleName: 'rd_engineer' },
        { userId: 102, roleName: 'plm_admin' },
      ],
      plmParts: [{ sap_code: 'ROH-R6M8', name: '贴片电阻-0805W8F6804T5E-厚声' }],
    });
    const actions = createParametricLibActions(db);

    const ctxSpoof = makeActionCtx(db, {
      user: { id: 999, username: 'spoof', roles: ['admin', 'plm_admin'] },
      headers: { 'x-role': 'plm_admin' },
      currentRole: 'admin',
    });
    await actions.parametricCategoryTree(ctxSpoof as any, async () => {});
    expect(ctxSpoof.status).toBe(403);

    const ctxEngRead = makeActionCtx(db, { user: { id: 101, nickname: '硬件工程师' } });
    await actions.parametricCategoryTree(ctxEngRead as any, async () => {});
    expect(ctxEngRead.status).toBe(200);
    expect(ctxEngRead.body.data.total_categories).toBe(21);

    const ctxEngBatch = makeActionCtx(db, {
      user: { id: 101, nickname: '硬件工程师', roles: ['plm_admin'] },
      headers: { 'x-role': 'plm_admin' },
      currentRole: 'plm_admin',
      body: { mode: 'dry_run' },
    });
    await actions.parametricBatchAutoParse(ctxEngBatch as any, async () => {});
    expect(ctxEngBatch.status).toBe(403);

    const ctxAdminBatch = makeActionCtx(db, {
      user: { id: 102, nickname: 'PLM管理员' },
      body: { mode: 'apply', limit: 100 },
    });
    await actions.parametricBatchAutoParse(ctxAdminBatch as any, async () => {});
    expect(ctxAdminBatch.status).toBe(200);
    expect(ctxAdminBatch.body.data.matched_parts_count).toBe(1);

    const fallbackDb = createMockDb({
      omitRolesCollection: true,
      usersFallbackRoles: { '201': ['rd_builder'] },
      plmParts: [{ sap_code: 'ROH-R6M8', name: '贴片电阻-0805W8F6804T5E-厚声' }],
    });
    const fallbackActions = createParametricLibActions(fallbackDb);
    const ctxFallback = makeActionCtx(fallbackDb, {
      user: { id: 201, nickname: '部门成员' },
      body: {
        sap_code: 'ROH-R6M8',
        category_code: 'resistor_smd',
        params: [{ param_key: 'package_case', raw_display_value: '0805' }],
      },
    });
    await fallbackActions.parametricPartSave(ctxFallback as any, async () => {});
    expect(ctxFallback.status).toBe(200);
    expect(ctxFallback.body.data.params[0].updated_by_name).toBe('研发构建工程师');
    expect(sanitizeParametricActorName('部门成员', '101', ['rd_engineer'])).toBe('研发工程师');
    expect(sanitizeParametricActorName('部门成员', '17', ['custom_unknown_role'])).toBe('研发成员');
    expect(sanitizeParametricActorName('林测试', '101', [])).toBe('研发成员');
  });
});

describe('category configuration', () => {
  it('deduplicates reads per database for 60 seconds, preserving an empty template set', async () => {
    const { getCategoryRegistry } = await import('../src/server/plm/category-registry');
    const db = createMockDb();
    db._tables.set('rd_plm_param_templates', []);
    const now = vi.spyOn(Date, 'now').mockReturnValue(100);
    try {
      const initial = await getCategoryRegistry(db);
      expect(initial.templates).toEqual([]);
      expect((await getCategoryRegistry(createMockDb())).templates.length).toBeGreaterThan(80);
      now.mockReturnValue(60099);
      expect(await getCategoryRegistry(db)).toBe(initial);
      now.mockReturnValue(60100);
      expect(await getCategoryRegistry(db)).not.toBe(initial);
    } finally {
      now.mockRestore();
    }
  });

  it('uses canonical roles, validates the whole tree and refreshes rules and templates after CAS writes', async () => {
    const db = createMockDb({ userRoles: [{ userId: 1, roleName: 'admin' }, { userId: 2, roleName: 'rd_member' }] });
    await seedParametricTemplates(db);
    const actions = createParametricLibActions(db);
    async function invoke(name: keyof typeof actions, body: Record<string, unknown> = {}, id = 1) {
      const ctx = makeActionCtx(db, { user: id ? { id, roles: ['admin'] } : null, body });
      await actions[name](ctx as any, async () => {});
      return ctx;
    }
    for (const name of ['parametricCategoryList', 'parametricCategoryUpsert', 'parametricTemplateUpsert',
      'parametricParseRuleTest', 'parametricCategoryReorder'] as const) {
      expect((await invoke(name, {}, 0)).status).toBe(401);
      expect((await invoke(name, {}, 2)).status).toBe(403);
    }
    expect((await invoke('parametricCategoryList')).body.data.categories).toHaveLength(34);
    const parse = async (name: string) => (await invoke('parametricPartAutoParse', { name })).body.data;
    expect(await parse('薄膜电容 10nF')).toMatchObject({ category_code: 'through_hole_passive' });
    const upsert = 'parametricCategoryUpsert';
    const leaf = { code: 'test_part', name: '测试元件', node_kind: 'leaf_category',
      parent_code: 'electronics_passive', parse_rules_json: [{ pattern: 'Alpha[0-9]{2}' }] };
    for (const pattern of ['(a+)+', '(a)\\1', 'a'.repeat(161), 'a?a?a?a?a?a?a?a?b']) {
      expect((await invoke('parametricParseRuleTest', { pattern, text: 'aaa' })).status).toBe(400);
      expect((await invoke(upsert, { ...leaf, parse_rules_json: [pattern] })).status).toBe(400);
    }
    expect((await invoke('parametricParseRuleTest', { pattern: '^alpha', text: 'Alpha20' })).body.data.matched).toBe(true);
    expect((await invoke(upsert, { ...leaf, code: 'all' })).status).toBe(400);
    expect((await invoke(upsert, { code: 'electronics_passive', parent_code: 'electronics_passive', lock_version: 1 })).status).toBe(400);
    expect((await invoke(upsert, { code: 'in_house', sap_product_types_json: ['9005'], lock_version: 1 })).status).toBe(400);
    expect((await invoke(upsert, { ...leaf, parent_code: leaf.code })).status).toBe(400);
    expect((await invoke(upsert, leaf)).status).toBe(200);
    expect((await invoke(upsert, leaf)).status).toBe(409);
    expect(await parse('Alpha20')).toMatchObject({ category_code: leaf.code, category_name: leaf.name });
    const tpl = { category_code: leaf.code, param_key: 'rating', param_label: '额定值', data_type: 'text',
      external_aliases_json: ['Rated Value'] };
    expect((await invoke('parametricTemplateUpsert', tpl)).status).toBe(200);
    expect((await invoke('parametricTemplateUpsert', tpl)).status).toBe(409);
    const { getCategoryRegistry } = await import('../src/server/plm/category-registry');
    const { searchKey } = await import('../src/server/part-catalog/candidates');
    expect(searchKey({ parameterId: 8, parameterText: 'Rated Value', valueText: '5' },
      await getCategoryRegistry(db), leaf.code)).toBe('rating');
    const items = [{ code: leaf.code, expected_lock_version: 1, sort_order: 0 }];
    expect((await invoke('parametricCategoryReorder', { items })).status).toBe(200);
    expect((await invoke('parametricCategoryReorder', { items })).status).toBe(409);
    expect((await invoke(upsert, { code: leaf.code, lock_version: 2, is_enabled: false })).status).toBe(200);
    expect((await parse('Alpha20')).category_code).toBeNull();
    expect(db._executedSql.filter((q: any) => q.sql.includes('INSERT INTO rd_plm_part_audit_logs'))).toHaveLength(4);
    await seedParametricTemplates(db);
    expect(db._tables.get('rd_plm_categories').find((r: any) => r.code === leaf.code)).toMatchObject({ is_enabled: false, lock_version: 3 });
  });
});
