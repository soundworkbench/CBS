import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  createDfmeaLabActions,
  DFMEA_LAB_ACTION_NAMES,
  DFMEA_LAB_COLLECTION_NAMES,
  DFMEA_LAB_COLLECTIONS,
  DFMEA_LAB_INDEX_NAMES,
  DFMEA_LAB_RESTRICTED_REST_COLLECTION_NAMES,
  ensureDfmeaLabTables,
  registerDfmeaLabCollections,
  RESTRICTED_REST_COLLECTION_NAMES,
} from '../src/server/dfmea-lab/index';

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

function createDfmeaMockDb(options: {
  dialect?: 'postgres' | 'sqlite';
  userRoles?: Array<{ userId?: number | string; user_id?: number | string; roleName?: string; role_name?: string }>;
  usersWithRoles?: Array<{ id: number | string; roles: Array<{ name: string }> }>;
  useUsersRepoFallback?: boolean;
  throwOnRolesLookup?: boolean;
  projects?: Array<{ id: number; work_item_id: string; name: string }>;
  forceZeroCasOnTable?: string;
  simulateTaskCodeConflicts?: number;
} = {}) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const executedSql: string[] = [];
  const lockCalls: Array<{ table: string; op: string; lock: unknown }> = [];
  let autoId = 1;
  let remainingTaskCodeConflicts = options.simulateTaskCodeConflicts ?? 0;

  if (options.userRoles) tables.set('rolesUsers', options.userRoles.map((r) => ({ ...r })));
  if (options.usersWithRoles) tables.set('users', options.usersWithRoles.map((u) => ({ ...u })));
  if (options.projects) tables.set('rd_projects', options.projects.map((p) => ({ ...p })));

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    const wrap = (row: Record<string, any>) => ({ ...row, toJSON: () => structuredClone(row) });

    return {
      async findAll(opts: Record<string, any> = {}) {
        if (name === 'rolesUsers' && options.throwOnRolesLookup) {
          throw new Error('DB role table unavailable');
        }
        if (opts.lock) lockCalls.push({ table: name, op: 'findAll', lock: opts.lock });
        let rows = getRows().filter((r) => matchesWhere(r, opts.where));
        if (Array.isArray(opts.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of opts.order) {
              const mult = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (a[field] === b[field]) continue;
              if (a[field] == null) return 1 * mult;
              if (b[field] == null) return -1 * mult;
              return (a[field] > b[field] ? 1 : -1) * mult;
            }
            return 0;
          });
        }
        return rows.map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        if (opts.lock) lockCalls.push({ table: name, op: 'findOne', lock: opts.lock });
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        if (name === 'rd_ipd_tasks' && remainingTaskCodeConflicts > 0) {
          remainingTaskCodeConflicts -= 1;
          const err: any = new Error('duplicate key value violates unique constraint "rd_ipd_tasks_task_code_key"');
          err.code = '23505';
          throw err;
        }
        const now = new Date('2026-12-10T06:00:00.000Z');
        const row = { id: autoId++, createdAt: now, updatedAt: now, ...structuredClone(values) };
        getRows().push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        if (options.forceZeroCasOnTable === name) return [0];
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
        tables.set(name, remaining);
        return rows.length - remaining.length;
      },
    };
  }

  const db: any = {
    sequelize: {
      getDialect: () => options.dialect ?? 'postgres',
      async query(sql: string) {
        executedSql.push(sql);
        return [[], {}];
      },
      async transaction<T>(fn: (t: any) => Promise<T>): Promise<T> {
        const snapshot = new Map<string, Array<Record<string, any>>>();
        for (const [k, v] of tables.entries()) snapshot.set(k, structuredClone(v));
        try {
          return await fn({ LOCK: { UPDATE: 'UPDATE' } });
        } catch (err) {
          tables.clear();
          for (const [k, v] of snapshot.entries()) tables.set(k, v);
          throw err;
        }
      },
    },
    collection(def: any) {
      const col = { name: def.name, def, model: makeModel(def.name) };
      collections.set(def.name, col);
      return col;
    },
    getCollection(name: string) {
      if (name === 'rolesUsers' && options.useUsersRepoFallback) return undefined;
      return collections.get(name);
    },
    getRepository(name: string) {
      if (name === 'rolesUsers' && options.useUsersRepoFallback) return undefined;
      if (name === 'users' && options.usersWithRoles) {
        return {
          async findOne(opts: any) {
            const found = (tables.get('users') ?? []).find((u) => String(u.id) === String(opts?.filterByTk));
            return found ? { ...found, toJSON: () => structuredClone(found) } : null;
          },
        };
      }
      const col = collections.get(name);
      if (!col) return undefined;
      return {
        async find(opts: any = {}) {
          return col.model.findAll({ where: opts.filter });
        },
        async findOne(opts: any = {}) {
          return col.model.findOne({ where: opts.filter });
        },
      };
    },
  };

  registerDfmeaLabCollections(db);
  db.collection({ name: 'rolesUsers' });
  db.collection({ name: 'rd_projects' });
  db.collection({ name: 'rd_ipd_tasks' });

  return { db, tables, executedSql, lockCalls };
}

function makeCtx(options: {
  db: any;
  user?: Record<string, any> | null;
  headers?: Record<string, string>;
  query?: Record<string, any>;
  body?: Record<string, any>;
  currentRole?: string;
}): any {
  return {
    db: options.db,
    headers: options.headers ?? {},
    state: { currentUser: options.user ?? undefined, currentRole: options.currentRole },
    request: {
      method: 'POST',
      headers: options.headers ?? {},
      query: options.query ?? {},
      body: options.body ?? {},
    },
    action: { params: { ...(options.query ?? {}), values: options.body } },
    status: 200,
    body: undefined as any,
  };
}

const VALID_DFMEA_PAYLOAD = {
  product_sap_code: '7019999919',
  subsystem: 'ex_safety',
  function_desc: '本安电源限流保护',
  failure_mode: '限流电阻阻值漂移',
  failure_effect: '超出本安火花点燃限值',
  failure_cause: '脉冲功率余量不足',
  severity_s: 9,
  occurrence_o: 4,
  detection_d: 5,
  recommended_action: '采用双冗余金属膜限流电阻并增加高温老化核验',
  owner_name: '硬件工程师',
};

describe('Wave 4B Lane Q — Schema, REST Alias & Size Guardrails', () => {
  it('exports RESTRICTED_REST_COLLECTION_NAMES alias, BIGINT FKs, and <= 60 byte index names', async () => {
    expect(DFMEA_LAB_COLLECTION_NAMES).toEqual(['rd_plm_dfmea_items', 'rd_plm_lab_test_metrics']);
    expect(RESTRICTED_REST_COLLECTION_NAMES).toEqual(DFMEA_LAB_RESTRICTED_REST_COLLECTION_NAMES);
    expect(DFMEA_LAB_COLLECTIONS).toHaveLength(2);
    for (const idxName of DFMEA_LAB_INDEX_NAMES) {
      expect(Buffer.byteLength(idxName, 'utf8')).toBeLessThanOrEqual(60);
    }

    const { db, executedSql } = createDfmeaMockDb({ dialect: 'postgres' });
    const res1 = await ensureDfmeaLabTables(db);
    const res2 = await ensureDfmeaLabTables(db);
    expect(res1.executed).toBeGreaterThan(0);
    expect(res2.executed).toBe(res1.executed);
    expect(executedSql.some((s) => s.includes('"created_by_user_id" BIGINT'))).toBe(true);
    expect(executedSql.some((s) => s.includes('"linked_task_id" BIGINT'))).toBe(true);
  });

  it('keeps every server dfmea-lab file < 600 lines and server test files < 650 lines', () => {
    const serverDir = path.resolve(__dirname, '../src/server/dfmea-lab');
    for (const f of fs.readdirSync(serverDir).filter((n) => n.endsWith('.ts'))) {
      const lines = fs.readFileSync(path.join(serverDir, f), 'utf8').split(/\r?\n/).length;
      expect(lines, `${f} must stay < 600 lines`).toBeLessThan(600);
    }
    for (const tf of ['server-dfmea.test.ts', 'server-lab-metrics.test.ts']) {
      const p = path.resolve(__dirname, tf);
      if (fs.existsSync(p)) {
        const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/).length;
        expect(lines, `${tf} must stay < 650 lines`).toBeLessThan(650);
      }
    }
  });
});

describe('Wave 4B Lane Q — Tightened DB-Backed RBAC Role Matrix & Fail-Closed Guards', () => {
  it('enforces read/write/delete matrix across rd_member, pmo, plm_admin, rd_viewer, rd_builder, admin, and unknown roles', async () => {
    const { db } = createDfmeaMockDb({
      userRoles: [
        { userId: 1, roleName: 'external_sales' },
        { userId: 2, roleName: 'rd_viewer' },
        { userId: 3, roleName: 'rd_member' },
        { userId: 4, roleName: 'pmo' },
        { userId: 5, roleName: 'plm_admin' },
        { userId: 6, roleName: 'rd_builder' },
        { userId: 7, roleName: 'admin' },
      ],
    });
    const actions = createDfmeaLabActions({ db });
    expect(DFMEA_LAB_ACTION_NAMES).toContain('dfmeaProjectOptions');

    // Unauthenticated & guest -> 401 (ignores X-Role: admin)
    const cUnauth = makeCtx({ db, headers: { 'X-Role': 'admin' }, currentRole: 'admin' });
    await actions.dfmeaList(cUnauth, async () => {});
    expect(cUnauth.status).toBe(401);

    const cGuest = makeCtx({ db, user: { id: 'guest', isGuest: true }, headers: { 'X-Role': 'admin' } });
    await actions.dfmeaList(cGuest, async () => {});
    expect(cGuest.status).toBe(401);

    // Unauthorized DB role (`external_sales`) -> 403 even on read!
    const cUnknownRole = makeCtx({ db, user: { id: 1, nickname: '访客甲' } });
    await actions.dfmeaList(cUnknownRole, async () => {});
    expect(cUnknownRole.status).toBe(403);

    // rd_viewer -> 200 read, 403 write
    const cViewerRead = makeCtx({ db, user: { id: 2 } });
    await actions.dfmeaList(cViewerRead, async () => {});
    expect(cViewerRead.status).toBe(200);
    const cViewerWrite = makeCtx({ db, user: { id: 2 }, body: VALID_DFMEA_PAYLOAD });
    await actions.dfmeaCreate(cViewerWrite, async () => {});
    expect(cViewerWrite.status).toBe(403);

    // Live OIDC rd_member, pmo, plm_admin -> 201 write, 403 delete!
    const createdIds: number[] = [];
    for (const uid of [3, 4, 5]) {
      const cWrite = makeCtx({ db, user: { id: uid }, body: VALID_DFMEA_PAYLOAD });
      await actions.dfmeaCreate(cWrite, async () => {});
      expect(cWrite.status).toBe(201);
      createdIds.push(cWrite.body.data.id);

      const cDelDenied = makeCtx({
        db,
        user: { id: uid },
        body: { id: cWrite.body.data.id, expected_lock_version: 1 },
      });
      await actions.dfmeaDelete(cDelDenied, async () => {});
      expect(cDelDenied.status).toBe(403);
    }

    // rd_builder & admin -> 200 delete
    const cBuilderDel = makeCtx({ db, user: { id: 6 }, body: { id: createdIds[0], expected_lock_version: 1 } });
    await actions.dfmeaDelete(cBuilderDel, async () => {});
    expect(cBuilderDel.status).toBe(200);

    const cAdminDel = makeCtx({ db, user: { id: 7 }, body: { id: createdIds[1], expected_lock_version: 1 } });
    await actions.dfmeaDelete(cAdminDel, async () => {});
    expect(cAdminDel.status).toBe(200);
  });

  it('fails closed with 403 when DB role lookup throws and supports users repo fallback', async () => {
    const broken = createDfmeaMockDb({ throwOnRolesLookup: true });
    const brokenActions = createDfmeaLabActions({ db: broken.db });
    const cFail = makeCtx({ db: broken.db, user: { id: 10, roles: ['admin'] } });
    await brokenActions.dfmeaList(cFail, async () => {});
    expect(cFail.status).toBe(403);

    const fb = createDfmeaMockDb({
      useUsersRepoFallback: true,
      usersWithRoles: [{ id: 12, roles: [{ name: 'rd_member' }] }],
    });
    const fbActions = createDfmeaLabActions({ db: fb.db });
    const cOk = makeCtx({ db: fb.db, user: { id: 12 } });
    await fbActions.dfmeaList(cOk, async () => {});
    expect(cOk.status).toBe(200);
  });
});

describe('Wave 4B Lane Q — Runtime Zero-PII, RPN Determinism & BIGINT Safety', () => {
  it('never writes OIDC nickname/username, rejects personal names in owner_name, and retains numeric user_id', async () => {
    const { db } = createDfmeaMockDb({
      userRoles: [{ userId: 88, roleName: 'rd_member' }],
    });
    const actions = createDfmeaLabActions({ db });
    const oidcUser = { id: 88, nickname: '技术员', username: 'reviewer@example.org' };

    // Personal name in owner_name -> 400
    for (const badOwner of ['技术员', 'Reviewer', 'developer@example.org', '' + '13'.padEnd(11, '0') + '']) {
      const cBad = makeCtx({
        db,
        user: oidcUser,
        body: { ...VALID_DFMEA_PAYLOAD, owner_name: badOwner },
      });
      await actions.dfmeaCreate(cBad, async () => {});
      expect(cBad.status).toBe(400);
    }

    // Valid controlled role + forged client RPN -> server recomputes & derives canonical role title only
    const cOk = makeCtx({
      db,
      user: oidcUser,
      body: { ...VALID_DFMEA_PAYLOAD, rpn_initial: 1, post_s: 9, post_o: 2, post_d: 2, rpn_residual: 1 },
    });
    await actions.dfmeaCreate(cOk, async () => {});
    expect(cOk.status).toBe(201);
    const rec = cOk.body.data;
    expect(rec.rpn_initial).toBe(180);
    expect(rec.rpn_residual).toBe(36);
    expect(rec.created_by_user_id).toBe(88);
    expect(rec.created_by_name).toBe('研发工程师');
    expect(rec.created_by_name).not.toContain('张');
    expect(rec.updated_by_user_id).toBe(88);
    expect(rec.updated_by_name).toBe('研发工程师');

    // Unsafe BIGINT ID overflow (> Number.MAX_SAFE_INTEGER) -> 400
    const cOverflow = makeCtx({
      db,
      user: oidcUser,
      query: { id: '9223372036854775807' },
    });
    await actions.dfmeaGet(cOverflow, async () => {});
    expect(cOverflow.status).toBe(400);
    expect(cOverflow.body.code).toBe('INVALID_BIGINT_ID');
  });
});

describe('Wave 4B Lane Q — Real Project Binding & Concurrent Task-Code Retry on Conversion', () => {
  it('blocks SAP fallback (400), rejects missing rd_projects (404), and writes real WBS work_item_id', async () => {
    const { db, tables, lockCalls } = createDfmeaMockDb({
      userRoles: [{ userId: 40, roleName: 'rd_member' }],
      projects: [{ id: 501, work_item_id: 'PROJ-2026-LAB1500', name: 'LAB1500 测量仪研发项目' }],
    });
    const actions = createDfmeaLabActions({ db });
    const actor = { id: 40, nickname: '真实姓名不可落库' };

    // Creating DFMEA referencing nonexistent project_id -> 404
    const cBadProj = makeCtx({
      db,
      user: actor,
      body: { ...VALID_DFMEA_PAYLOAD, project_id: 99999 },
    });
    await actions.dfmeaCreate(cBadProj, async () => {});
    expect(cBadProj.status).toBe(404);
    expect(cBadProj.body.code).toBe('PROJECT_NOT_FOUND');

    // Create DFMEA without project_id -> succeeds, but conversion WITHOUT project_id MUST fail 400!
    const cNoProj = makeCtx({ db, user: actor, body: VALID_DFMEA_PAYLOAD });
    await actions.dfmeaCreate(cNoProj, async () => {});
    expect(cNoProj.status).toBe(201);
    const dfmeaId = cNoProj.body.data.id;

    const cConvMissingProj = makeCtx({
      db,
      user: actor,
      body: { id: dfmeaId, expected_lock_version: 1 },
    });
    await actions.dfmeaConvertToTask(cConvMissingProj, async () => {});
    expect(cConvMissingProj.status).toBe(400);
    expect(cConvMissingProj.body.code).toBe('PROJECT_REQUIRED');
    expect(tables.get('rd_ipd_tasks') ?? []).toHaveLength(0);

    // Convert with nonexistent project_id -> 404
    const cConvGhostProj = makeCtx({
      db,
      user: actor,
      body: { id: dfmeaId, expected_lock_version: 1, project_id: 88888 },
    });
    await actions.dfmeaConvertToTask(cConvGhostProj, async () => {});
    expect(cConvGhostProj.status).toBe(404);
    expect(cConvGhostProj.body.code).toBe('PROJECT_NOT_FOUND');

    // Convert with real rd_projects.id=501 -> 201, writes PROJ-2026-LAB1500 (NOT SAP code!), backfills dfmea.project_id
    const cConvOk = makeCtx({
      db,
      user: actor,
      body: { id: dfmeaId, expected_lock_version: 1, project_id: 501 },
    });
    await actions.dfmeaConvertToTask(cConvOk, async () => {});
    expect(cConvOk.status).toBe(201);
    expect(cConvOk.body.data.task.project_id).toBe('PROJ-2026-LAB1500');
    expect(cConvOk.body.data.task.project_id).not.toBe('7019999919');
    expect(cConvOk.body.data.task.assignee_name).toBe('硬件工程师');
    expect(cConvOk.body.data.dfmea.project_id).toBe(501);
    expect(cConvOk.body.data.dfmea.linked_task_id).toBe(cConvOk.body.data.task.id);
    expect(lockCalls.some((c) => c.table === 'rd_plm_dfmea_items' && c.lock === 'UPDATE')).toBe(true);

    // Duplicate conversion -> 409 DFMEA_TASK_ALREADY_LINKED
    const cDup = makeCtx({ db, user: actor, body: { id: dfmeaId, expected_lock_version: 2 } });
    await actions.dfmeaConvertToTask(cDup, async () => {});
    expect(cDup.status).toBe(409);
    expect(cDup.body.code).toBe('DFMEA_TASK_ALREADY_LINKED');
  });

  it('retries task_code 23505 conflicts outside the transaction and rolls back on CAS 0-row failure', async () => {
    const retryDb = createDfmeaMockDb({
      userRoles: [{ userId: 42, roleName: 'rd_member' }],
      projects: [{ id: 502, work_item_id: 'PROJ-2026-RETRY', name: '并发测试项目' }],
      simulateTaskCodeConflicts: 2, // first 2 attempts throw PG 23505; 3rd succeeds!
    });
    const retryActions = createDfmeaLabActions({ db: retryDb.db });
    const cCreate = makeCtx({
      db: retryDb.db,
      user: { id: 42 },
      body: { ...VALID_DFMEA_PAYLOAD, project_id: 502 },
    });
    await retryActions.dfmeaCreate(cCreate, async () => {});
    expect(cCreate.status).toBe(201);

    const cConv = makeCtx({
      db: retryDb.db,
      user: { id: 42 },
      body: { id: cCreate.body.data.id, expected_lock_version: 1 },
    });
    await retryActions.dfmeaConvertToTask(cConv, async () => {});
    expect(cConv.status).toBe(201);
    expect(cConv.body.data.task.task_code).toBe('TSK-2026-003');

    // CAS 0-row conflict rolls back inserted rd_ipd_tasks row cleanly
    const casDb = createDfmeaMockDb({
      userRoles: [{ userId: 43, roleName: 'rd_member' }],
      projects: [{ id: 503, work_item_id: 'PROJ-2026-CAS', name: 'CAS 回滚项目' }],
      forceZeroCasOnTable: 'rd_plm_dfmea_items',
    });
    const casActions = createDfmeaLabActions({ db: casDb.db });
    const c2 = makeCtx({
      db: casDb.db,
      user: { id: 43 },
      body: { ...VALID_DFMEA_PAYLOAD, project_id: 503 },
    });
    await casActions.dfmeaCreate(c2, async () => {});
    const cCasConv = makeCtx({
      db: casDb.db,
      user: { id: 43 },
      body: { id: c2.body.data.id, expected_lock_version: 1 },
    });
    await casActions.dfmeaConvertToTask(cCasConv, async () => {});
    expect(cCasConv.status).toBe(409);
    expect(casDb.tables.get('rd_ipd_tasks') ?? []).toHaveLength(0);
  });

  it('rejects cross-project conversion (PROJECT_MISMATCH 409) and locks project_id once linked_task_id is set', async () => {
    const { db, tables } = createDfmeaMockDb({
      userRoles: [{ userId: 44, roleName: 'rd_member' }],
      projects: [
        { id: 601, work_item_id: 'PROJ-A', name: '项目 A' },
        { id: 602, work_item_id: 'PROJ-B', name: '项目 B' },
      ],
    });
    const actions = createDfmeaLabActions({ db });
    const actor = { id: 44 };

    // Create DFMEA bound to Project A (id=601)
    const cCreate = makeCtx({
      db,
      user: actor,
      body: { ...VALID_DFMEA_PAYLOAD, project_id: 601 },
    });
    await actions.dfmeaCreate(cCreate, async () => {});
    expect(cCreate.status).toBe(201);
    const dfmeaId = cCreate.body.data.id;

    // Attempting to convert to Project B (id=602) -> 409 PROJECT_MISMATCH, zero tasks created!
    const cMismatch = makeCtx({
      db,
      user: actor,
      body: { id: dfmeaId, expected_lock_version: 1, project_id: 602 },
    });
    await actions.dfmeaConvertToTask(cMismatch, async () => {});
    expect(cMismatch.status).toBe(409);
    expect(cMismatch.body.code).toBe('PROJECT_MISMATCH');
    expect(tables.get('rd_ipd_tasks') ?? []).toHaveLength(0);

    // Converting to same Project A (id=601) -> 201 succeeds
    const cOk = makeCtx({
      db,
      user: actor,
      body: { id: dfmeaId, expected_lock_version: 1, project_id: 601 },
    });
    await actions.dfmeaConvertToTask(cOk, async () => {});
    expect(cOk.status).toBe(201);
    expect(cOk.body.data.task.project_id).toBe('PROJ-A');
    expect(cOk.body.data.dfmea.project_id).toBe(601);

    // Updating project_id to Project B or null AFTER linked_task_id is set -> 409 LINKED_TASK_PROJECT_LOCKED
    const cRebindB = makeCtx({
      db,
      user: actor,
      body: { id: dfmeaId, expected_lock_version: 2, project_id: 602 },
    });
    await actions.dfmeaUpdate(cRebindB, async () => {});
    expect(cRebindB.status).toBe(409);
    expect(cRebindB.body.code).toBe('LINKED_TASK_PROJECT_LOCKED');

    const cClearProj = makeCtx({
      db,
      user: actor,
      body: { id: dfmeaId, expected_lock_version: 2, project_id: null },
    });
    await actions.dfmeaUpdate(cClearProj, async () => {});
    expect(cClearProj.status).toBe(409);
    expect(cClearProj.body.code).toBe('LINKED_TASK_PROJECT_LOCKED');
  });
});
