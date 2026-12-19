import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import { IPD_OPS_COLLECTIONS } from '../src/server/ipd-ops/collections';
import { RD_WORKBENCH_COLLECTIONS } from '../src/server/collections';
import {
  bulkEditWorkItems,
  createPowerUxActions,
  deleteSavedView,
  ensurePowerUxTables,
  listSavedViews,
  POWER_UX_ACTION_NAMES,
  POWER_UX_DDL_STATEMENTS,
  POWER_UX_READONLY_REST_COLLECTION_NAMES,
  POWER_UX_RESTRICTED_REST_COLLECTION_NAMES,
  PowerUxServiceError,
  rdSavedViewsCollection,
  registerPowerUxCollections,
  RESTRICTED_REST_COLLECTION_NAMES,
  searchCommandPalette,
  upsertSavedView,
  type PowerUxActor,
} from '../src/server/power-ux/index';
import { MAX_BULK_EDIT_IDS, MAX_SAVED_VIEWS_PER_USER_SCOPE } from '../src/shared/power-ux/index';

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

function createInMemoryDb(
  options: { withRolesUsers?: boolean; dialect?: 'memory' | 'postgres' | 'sqlite' } = {},
) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const sqlCalls: Array<{ sql: string; bind?: unknown[] }> = [];
  const findAllCalls: Array<{ table: string; opts: Record<string, any> }> = [];
  let autoId = 1;

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
      async destroy() {
        const list = getRows();
        const idx = list.findIndex((r) => r.id === row.id);
        if (idx >= 0) list.splice(idx, 1);
      },
    });

    return {
      async findAll(opts: Record<string, any> = {}) {
        findAllCalls.push({ table: name, opts });
        let rows = getRows().filter((r) => matchesWhere(r, opts.where));
        if (Array.isArray(opts.order) && opts.order.length > 0) {
          const [field, dir] = opts.order[0];
          rows = [...rows].sort((a, b) => {
            const cmp = Number(a[field] ?? 0) - Number(b[field] ?? 0);
            return String(dir).toUpperCase() === 'DESC' ? -cmp : cmp;
          });
        }
        return rows.map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        const now = new Date();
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
            count++;
          }
        }
        return [count];
      },
      async destroy(opts: Record<string, any> = {}) {
        const rows = getRows();
        let count = 0;
        for (let i = rows.length - 1; i >= 0; i--) {
          if (matchesWhere(rows[i]!, opts.where)) {
            rows.splice(i, 1);
            count++;
          }
        }
        return count;
      },
    };
  }

  const dialect = options.dialect ?? 'memory';

  const db: any = {
    sequelize: {
      getDialect: () => dialect,
      async transaction(fn: (tx: any) => Promise<any>) {
        return fn({ LOCK: { UPDATE: 'UPDATE' } });
      },
      async query(sql: string, opts: { bind?: unknown[]; transaction?: unknown } = {}) {
        sqlCalls.push({ sql, bind: opts.bind });
        // Simulate Postgres FOR UPDATE query for rd_ipd_tasks / rd_ipd_issues
        if (/SELECT \* FROM "(rd_ipd_tasks|rd_ipd_issues)" WHERE deleted_at IS NULL AND "id" = ANY\(\$1::bigint\[\]\) ORDER BY "id" ASC FOR UPDATE/.test(sql)) {
          const table = sql.includes('rd_ipd_tasks') ? 'rd_ipd_tasks' : 'rd_ipd_issues';
          const ids = Array.isArray(opts.bind?.[0]) ? (opts.bind![0] as number[]) : [];
          const rows = (tables.get(table) ?? [])
            .filter((r) => r.deleted_at == null && ids.includes(Number(r.id)))
            .sort((a, b) => Number(a.id) - Number(b.id));
          return [rows];
        }
        // Simulate Postgres search queries (return empty by default; test verifies parameterization)
        return [[]];
      },
    },
    collection(def: any) {
      const col = { name: def.name, def, model: makeModel(def.name) };
      collections.set(def.name, col);
      if (!tables.has(def.name)) tables.set(def.name, []);
      return col;
    },
    getCollection(name: string) {
      return collections.get(name);
    },
    _rows(name: string) {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    },
    _sqlCalls: sqlCalls,
    _findAllCalls: findAllCalls,
  };

  for (const def of [...RD_WORKBENCH_COLLECTIONS, ...IPD_OPS_COLLECTIONS]) {
    db.collection(def);
  }
  registerPowerUxCollections(db);
  if (options.withRolesUsers) {
    db.collection({ name: 'rolesUsers', fields: [] });
  }
  return db;
}

function makeActionCtx(
  db: any,
  opts: {
    user?: Record<string, any> | null;
    currentRole?: string;
    headers?: Record<string, string>;
    query?: Record<string, string>;
    body?: Record<string, unknown>;
  } = {},
) {
  return {
    db,
    state: {
      currentUser: opts.user ?? undefined,
      currentRole: opts.currentRole,
    },
    headers: opts.headers ?? {},
    request: {
      headers: opts.headers ?? {},
      query: opts.query ?? {},
      body: opts.body ?? {},
    },
    action: { params: {} },
    status: 200,
    body: undefined as any,
    withoutDataWrapping: false,
  } as any;
}

const USER_A: PowerUxActor = {
  userId: '101',
  ownerUserId: 101,
  name: '研发工程师',
  roles: ['rd_engineer'],
};

const USER_B: PowerUxActor = {
  userId: '202',
  ownerUserId: 202,
  name: '硬件工程师',
  roles: ['rd_engineer'],
};

const VIEWER_USER: PowerUxActor = {
  userId: '303',
  ownerUserId: 303,
  name: '只读访客成员',
  roles: ['viewer'],
};

const ADMIN_USER: PowerUxActor = {
  userId: '1',
  ownerUserId: 1,
  name: 'PDT经理',
  roles: ['root'],
};

describe('Power UX schema & idempotent DDL', () => {
  it('defines rd_saved_views with uq_rd_saved_views_owner_scope_name and all index names <= 60 bytes', () => {
    expect(rdSavedViewsCollection.name).toBe('rd_saved_views');
    const indexes = (rdSavedViewsCollection.indexes ?? []) as Array<{ name?: string; unique?: boolean }>;
    expect(indexes.some((i) => i.name === 'uq_rd_saved_views_owner_scope_name' && i.unique)).toBe(true);

    for (const idx of indexes) {
      expect(Buffer.byteLength(String(idx.name ?? ''), 'utf8')).toBeLessThanOrEqual(60);
    }

    const indexNameMatches = POWER_UX_DDL_STATEMENTS.flatMap((sql) =>
      Array.from(sql.matchAll(/INDEX IF NOT EXISTS "([^"]+)"/g), (m) => m[1]),
    );
    expect(indexNameMatches).toContain('uq_rd_saved_views_owner_scope_name');
    for (const idxName of indexNameMatches) {
      expect(Buffer.byteLength(idxName, 'utf8')).toBeLessThanOrEqual(60);
    }

    // P1-2: rd_saved_views MUST be explicitly restricted from loggedIn native REST list/get
    expect(POWER_UX_RESTRICTED_REST_COLLECTION_NAMES).toEqual(['rd_saved_views']);
    expect(RESTRICTED_REST_COLLECTION_NAMES).toEqual(['rd_saved_views']);
    expect(POWER_UX_READONLY_REST_COLLECTION_NAMES).toEqual([]);
  });

  it('executes ensurePowerUxTables idempotently on PostgreSQL and skips cleanly on non-PG', async () => {
    const memDb = createInMemoryDb({ dialect: 'memory' });
    const memRes = await ensurePowerUxTables(memDb);
    expect(memRes.executed).toBe(0);

    const pgDb = createInMemoryDb({ dialect: 'postgres' });
    const res1 = await ensurePowerUxTables(pgDb);
    const res2 = await ensurePowerUxTables(pgDb);
    expect(res1.executed).toBe(POWER_UX_DDL_STATEMENTS.length);
    expect(res2.executed).toBe(POWER_UX_DDL_STATEMENTS.length);
    expect(pgDb._sqlCalls[0].sql).toContain('CREATE TABLE IF NOT EXISTS "rd_saved_views"');
  });
});

describe('Fail-closed DB-backed authentication & RBAC on actions', () => {
  it('returns 401 across all 5 Power UX actions when unauthenticated or guest', async () => {
    const db = createInMemoryDb({ withRolesUsers: true });
    const actions = createPowerUxActions({ db });

    expect(Object.keys(actions).sort()).toEqual([...POWER_UX_ACTION_NAMES].sort());

    for (const actionName of POWER_UX_ACTION_NAMES) {
      const ctxUnauth = makeActionCtx(db, { user: null });
      await actions[actionName](ctxUnauth, async () => {});
      expect(ctxUnauth.status).toBe(401);
      expect(ctxUnauth.body?.code).toBe('UNAUTHORIZED');

      const ctxGuest = makeActionCtx(db, {
        user: { id: 'guest', username: 'guest', isGuest: true, roles: ['guest'] },
      });
      await actions[actionName](ctxGuest, async () => {});
      expect(ctxGuest.status).toBe(401);
    }
  });

  it('ignores spoofed X-Role / ctx.state.currentRole and enforces canonical DB rolesUsers on bulkEditWorkItems', async () => {
    const db = createInMemoryDb({ withRolesUsers: true });
    db._rows('rolesUsers').push({ userId: 303, roleName: 'viewer' });
    db._rows('rd_ipd_tasks').push({
      id: 10,
      task_code: 'TSK-2026-010',
      project_id: 'PRJ-1',
      title: '原理图复核',
      priority: 'P1',
      status: 'todo',
      assignee_name: '硬件工程师',
      lock_version: 1,
    });

    const actions = createPowerUxActions({ db });

    // Attacker spoofs X-Role: root and currentRole: admin, but DB says viewer -> MUST 403!
    const spoofCtx = makeActionCtx(db, {
      user: { id: 303, username: 'viewer_member', roles: ['root', 'admin'] },
      currentRole: 'root',
      headers: { 'x-role': 'root' },
      body: {
        entityType: 'tasks',
        ids: [10],
        patch: { status: 'in_progress' },
      },
    });
    await actions.bulkEditWorkItems(spoofCtx, async () => {});
    expect(spoofCtx.status).toBe(403);
    expect(spoofCtx.body?.code).toBe('FORBIDDEN');
    expect(db._rows('rd_ipd_tasks')[0].status).toBe('todo');

    // Authorized rd_engineer in DB rolesUsers -> succeeds with 200
    db._rows('rolesUsers').push({ userId: 101, roleName: 'rd_engineer' });
    const okCtx = makeActionCtx(db, {
      user: { id: 101, username: 'eng_member' },
      body: {
        entityType: 'tasks',
        ids: [10],
        patch: { status: 'in_progress' },
      },
    });
    await actions.bulkEditWorkItems(okCtx, async () => {});
    expect(okCtx.status).toBe(200);
    expect(okCtx.body?.data?.updatedIds).toEqual([10]);
    expect(db._rows('rd_ipd_tasks')[0].status).toBe('in_progress');
  });

  it('supports end-to-end savedViewsList/Upsert/Delete and commandPaletteSearch through createPowerUxActions', async () => {
    const db = createInMemoryDb({ withRolesUsers: true });
    db._rows('rolesUsers').push({ userId: 101, roleName: 'rd_engineer' });
    db._rows('rd_plm_parts').push({
      id: 1,
      sap_code: '20109999',
      name: '防爆测量探头',
      rev: 'A.2',
      category: '传感器模组',
      reuse_grade: 'CBB 复用',
      lifecycle: '已发布',
    });
    const actions = createPowerUxActions({ db });

    const createCtx = makeActionCtx(db, {
      user: { id: 101, username: 'eng_member' },
      body: {
        scope: 'plm_parts',
        name: 'CBB 复用器件',
        filters: { reuseGrade: 'CBB 复用' },
        isPinned: true,
        isDefault: true,
      },
    });
    await actions.savedViewsUpsert(createCtx, async () => {});
    expect(createCtx.status).toBe(201);
    const createdId = createCtx.body?.data?.id;
    expect(createdId).toBeGreaterThan(0);

    const listCtx = makeActionCtx(db, {
      user: { id: 101, username: 'eng_member' },
      query: { scope: 'plm_parts' },
    });
    await actions.savedViewsList(listCtx, async () => {});
    expect(listCtx.status).toBe(200);
    expect(listCtx.body?.data?.items).toHaveLength(1);

    const searchCtx = makeActionCtx(db, {
      user: { id: 101, username: 'eng_member' },
      query: { q: '20109999', limit: '5' },
    });
    await actions.commandPaletteSearch(searchCtx, async () => {});
    expect(searchCtx.status).toBe(200);
    expect(searchCtx.body?.data?.groups?.parts).toHaveLength(1);
    expect(searchCtx.body?.data?.groups?.parts[0]?.code).toBe('20109999');

    const delCtx = makeActionCtx(db, {
      user: { id: 101, username: 'eng_member' },
      query: { id: String(createdId) },
    });
    await actions.savedViewsDelete(delCtx, async () => {});
    expect(delCtx.status).toBe(200);
    expect(delCtx.body?.data?.deletedId).toBe(createdId);
  });

  it('[P0-1] fails closed (403) across ALL 5 actions for 0-role revoked accounts, DB role errors, and mcp_readonly writes', async () => {
    const db = createInMemoryDb({ withRolesUsers: true });
    // Seed an existing view owned by user 404 (mcp_readonly) to verify delete is also blocked
    db._rows('rd_saved_views').push({
      id: 77,
      owner_user_id: 404,
      scope: 'tasks',
      name: '遗留视图',
      filters_json: {},
      sort_json: null,
      is_pinned: false,
      is_default: false,
      lock_version: 1,
    });
    db._rows('rolesUsers').push({ userId: 404, roleName: 'mcp_readonly' });
    const actions = createPowerUxActions({ db });

    // 1. Revoked account (user 909 has 0 rows in rolesUsers, even with spoofed user.roles) -> 403 on ALL 5 actions
    const payloads: Record<(typeof POWER_UX_ACTION_NAMES)[number], { query?: Record<string, string>; body?: Record<string, unknown> }> = {
      savedViewsList: { query: { scope: 'tasks' } },
      savedViewsUpsert: { body: { scope: 'tasks', name: '越权新建', filters: {} } },
      savedViewsDelete: { query: { id: '77' } },
      bulkEditWorkItems: { body: { entityType: 'tasks', ids: [1], patch: { status: 'done' } } },
      commandPaletteSearch: { query: { q: '测量' } },
    };
    for (const actionName of POWER_UX_ACTION_NAMES) {
      const ctx = makeActionCtx(db, {
        user: { id: 909, username: 'revoked_user', roles: ['root'] },
        headers: { 'x-role': 'root' },
        ...payloads[actionName],
      });
      await actions[actionName](ctx, async () => {});
      expect(ctx.status).toBe(403);
      expect(ctx.body?.code).toBe('FORBIDDEN');
    }

    // 2. mcp_readonly can read savedViewsList & commandPaletteSearch, but CANNOT upsert or delete saved views (403)
    const mcpListCtx = makeActionCtx(db, { user: { id: 404, username: 'mcp_bot' }, query: { scope: 'tasks' } });
    await actions.savedViewsList(mcpListCtx, async () => {});
    expect(mcpListCtx.status).toBe(200);

    const mcpUpsertCtx = makeActionCtx(db, {
      user: { id: 404, username: 'mcp_bot' },
      body: { scope: 'tasks', name: '只读禁止写入', filters: {} },
    });
    await actions.savedViewsUpsert(mcpUpsertCtx, async () => {});
    expect(mcpUpsertCtx.status).toBe(403);

    const mcpDelCtx = makeActionCtx(db, { user: { id: 404, username: 'mcp_bot' }, query: { id: '77' } });
    await actions.savedViewsDelete(mcpDelCtx, async () => {});
    expect(mcpDelCtx.status).toBe(403);

    // 3. When rolesUsers DB query throws unexpectedly -> strictly fail-closed 403 on ALL 5 actions
    const brokenDb = createInMemoryDb({ withRolesUsers: true });
    brokenDb.getCollection('rolesUsers').model.findAll = async () => {
      throw new Error('DB connection lost');
    };
    const brokenActions = createPowerUxActions({ db: brokenDb });
    for (const actionName of POWER_UX_ACTION_NAMES) {
      const ctx = makeActionCtx(brokenDb, {
        user: { id: 101, username: 'eng', roles: ['root'] },
        ...payloads[actionName],
      });
      await brokenActions[actionName](ctx, async () => {});
      expect(ctx.status).toBe(403);
    }
  });

  it('[P1-1] falls back to snake_case user_id when rolesUsers userId column query throws SequelizeDatabaseError', async () => {
    const db = createInMemoryDb({ withRolesUsers: true });
    const rolesCol = db.getCollection('rolesUsers');
    rolesCol.model.findAll = async (opts: any) => {
      if (opts?.where && 'userId' in opts.where) {
        throw new Error('column "userId" does not exist');
      }
      if (opts?.where && String(opts.where.user_id) === '101') {
        return [{ toJSON: () => ({ user_id: 101, role_name: 'rd_engineer' }) }];
      }
      return [];
    };
    const actions = createPowerUxActions({ db });
    const ctx = makeActionCtx(db, {
      user: { id: 101, username: 'snake_case_eng' },
      body: { scope: 'tasks', name: '下划线回退视图', filters: { status: 'todo' } },
    });
    await actions.savedViewsUpsert(ctx, async () => {});
    expect(ctx.status).toBe(201);
    expect(ctx.body?.data?.name).toBe('下划线回退视图');
  });
});

describe('Saved Views service (isolation, 30-limit, whitelist, 16KB, default swap)', () => {
  it('enforces strict cross-user isolation on list, update (403), and delete (403)', async () => {
    const db = createInMemoryDb();
    const created = await upsertSavedView(
      db,
      {
        scope: 'tasks',
        name: '我的 P0 阻塞任务',
        filters: { priority: 'P0', status: 'blocked' },
        sort: { field: 'plannedEnd', direction: 'asc' },
        isPinned: true,
        isDefault: true,
      },
      USER_A,
    );
    expect(created.ownerUserId).toBe('101');
    expect(created.isDefault).toBe(true);

    // User B sees 0 views
    const listB = await listSavedViews(db, USER_B, { scope: 'tasks' });
    expect(listB.total).toBe(0);
    expect(listB.items).toEqual([]);

    // User B cannot update User A's view
    await expect(
      upsertSavedView(
        db,
        { id: created.id, scope: 'tasks', name: '篡改名称', filters: {} },
        USER_B,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN_SAVED_VIEW_ACCESS' });

    // User B cannot delete User A's view
    await expect(deleteSavedView(db, { id: created.id }, USER_B)).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN_SAVED_VIEW_ACCESS',
    });

    // User A can still see and delete own view
    const listA = await listSavedViews(db, USER_A, { scope: 'tasks' });
    expect(listA.total).toBe(1);
    const delRes = await deleteSavedView(db, { id: created.id }, USER_A);
    expect(delRes).toEqual({ deletedId: created.id, scope: 'tasks' });
  });

  it('enforces per-user per-scope max 30 views, duplicate name 409, whitelist & 16KB filter cap', async () => {
    const db = createInMemoryDb();

    // Disallowed filter field rejected
    await expect(
      upsertSavedView(
        db,
        { scope: 'tasks', name: '非法字段视图', filters: { sqlInject: '1=1' } },
        USER_A,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'DISALLOWED_FILTER_FIELD' });

    // >16KB filters_json rejected
    const hugeFilterArray = Array.from({ length: 45 }, (_, i) => `${i}_${'x'.repeat(400)}`);
    await expect(
      upsertSavedView(
        db,
        { scope: 'tasks', name: '超大筛选视图', filters: { q: hugeFilterArray } },
        USER_A,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'FILTERS_PAYLOAD_TOO_LARGE' });

    // Fill 30 views in `tasks`
    for (let i = 1; i <= MAX_SAVED_VIEWS_PER_USER_SCOPE; i++) {
      await upsertSavedView(
        db,
        { scope: 'tasks', name: `视图-${i}`, filters: { priority: 'P1' } },
        USER_A,
      );
    }

    // Duplicate name rejected with 409
    await expect(
      upsertSavedView(db, { scope: 'tasks', name: '视图-1', filters: {} }, USER_A),
    ).rejects.toMatchObject({ status: 400, code: 'SAVED_VIEW_LIMIT_EXCEEDED' });

    // Another scope for User A still allowed
    const issueView = await upsertSavedView(
      db,
      { scope: 'issues', name: 'S0 严重缺陷', filters: { severity: 'S0' } },
      USER_A,
    );
    expect(issueView.scope).toBe('issues');

    // Duplicate name in issues scope returns 409
    await expect(
      upsertSavedView(db, { scope: 'issues', name: 'S0 严重缺陷', filters: {} }, USER_A),
    ).rejects.toMatchObject({ status: 409, code: 'DUPLICATE_SAVED_VIEW_NAME' });
  });

  it('atomically clears old default view in same (owner, scope) without touching other scopes/users', async () => {
    const db = createInMemoryDb();
    const v1 = await upsertSavedView(
      db,
      { scope: 'tasks', name: '默认A', filters: { status: 'todo' }, isDefault: true },
      USER_A,
    );
    const otherScopeDefault = await upsertSavedView(
      db,
      { scope: 'issues', name: '问题默认', filters: { status: 'open' }, isDefault: true },
      USER_A,
    );
    const otherUserDefault = await upsertSavedView(
      db,
      { scope: 'tasks', name: '用户B默认', filters: { status: 'todo' }, isDefault: true },
      USER_B,
    );

    const v2 = await upsertSavedView(
      db,
      { scope: 'tasks', name: '默认B', filters: { status: 'in_progress' }, isDefault: true },
      USER_A,
    );
    expect(v2.isDefault).toBe(true);

    const listA = await listSavedViews(db, USER_A, { scope: 'tasks' });
    const row1 = listA.items.find((i) => i.id === v1.id)!;
    const row2 = listA.items.find((i) => i.id === v2.id)!;
    expect(row1.isDefault).toBe(false);
    expect(row2.isDefault).toBe(true);

    // Other scope & other user defaults untouched
    const listAIssues = await listSavedViews(db, USER_A, { scope: 'issues' });
    expect(listAIssues.items.find((i) => i.id === otherScopeDefault.id)?.isDefault).toBe(true);
    const listBTasks = await listSavedViews(db, USER_B, { scope: 'tasks' });
    expect(listBTasks.items.find((i) => i.id === otherUserDefault.id)?.isDefault).toBe(true);
  });
});

describe('Bulk Edit service (100 limit, enum guard, id ASC FOR UPDATE, outcome summary)', () => {
  it('rejects > 100 IDs (400), viewer role (403), invalid enums (400), and unsupported fields (400)', async () => {
    const db = createInMemoryDb();

    // Viewer blocked with 403
    await expect(
      bulkEditWorkItems(
        db,
        { entityType: 'tasks', ids: [1], patch: { status: 'done' } },
        VIEWER_USER,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

    // > 100 IDs rejected with 400 BULK_LIMIT_EXCEEDED
    const tooManyIds = Array.from({ length: MAX_BULK_EDIT_IDS + 1 }, (_, i) => i + 1);
    await expect(
      bulkEditWorkItems(
        db,
        { entityType: 'tasks', ids: tooManyIds, patch: { status: 'done' } },
        USER_A,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'BULK_LIMIT_EXCEEDED' });

    // Invalid task status enum rejected
    await expect(
      bulkEditWorkItems(
        db,
        { entityType: 'tasks', ids: [1], patch: { status: 'hacked_status' } },
        USER_A,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_STATUS_ENUM' });

    // Invalid issue status enum (task status passed to issues) rejected
    await expect(
      bulkEditWorkItems(
        db,
        { entityType: 'issues', ids: [1], patch: { status: 'in_progress' } },
        USER_A,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_STATUS_ENUM' });

    // Unsupported field for issues (dueDate) rejected
    await expect(
      bulkEditWorkItems(
        db,
        { entityType: 'issues', ids: [1], patch: { dueDate: '2026-12-31' } },
        USER_A,
      ),
    ).rejects.toMatchObject({ status: 400, code: 'UNSUPPORTED_BULK_FIELD' });
  });

  it('locks rows in strictly ascending id ASC order with FOR UPDATE on PostgreSQL', async () => {
    const pgDb = createInMemoryDb({ dialect: 'postgres' });
    pgDb._rows('rd_ipd_tasks').push(
      { id: 9, task_code: 'T-9', project_id: 'P1', title: 'Task 9', status: 'todo', priority: 'P2', assignee_name: '', lock_version: 1 },
      { id: 2, task_code: 'T-2', project_id: 'P1', title: 'Task 2', status: 'todo', priority: 'P2', assignee_name: '', lock_version: 1 },
      { id: 5, task_code: 'T-5', project_id: 'P1', title: 'Task 5', status: 'todo', priority: 'P2', assignee_name: '', lock_version: 1 },
    );

    const res = await bulkEditWorkItems(
      pgDb,
      {
        entityType: 'tasks',
        ids: [9, 2, 5, 2],
        patch: { status: 'in_progress', priority: 'P0', assigneeName: '测试负责人' },
      },
      USER_A,
    );

    expect(res.updatedIds).toEqual([2, 5, 9]);
    expect(res.skipped).toEqual([]);
    expect(res.failed).toEqual([]);

    const forUpdateCall = pgDb._sqlCalls.find((c: any) =>
      String(c.sql).includes('ORDER BY "id" ASC FOR UPDATE'),
    );
    expect(forUpdateCall).toBeDefined();
    expect(String(forUpdateCall.sql)).toContain('deleted_at IS NULL');
    expect(forUpdateCall.bind).toEqual([[2, 5, 9]]);
  });

  it('[P2-1] omits FOR UPDATE lock option on SQLite dialect and when transaction is absent', async () => {
    const sqliteDb = createInMemoryDb({ dialect: 'sqlite' });
    sqliteDb._rows('rd_ipd_tasks').push({
      id: 1,
      task_code: 'T-1',
      project_id: 'P1',
      title: 'SQLite Task',
      status: 'todo',
      priority: 'P1',
      assignee_name: '',
      lock_version: 1,
    });
    const res = await bulkEditWorkItems(
      sqliteDb,
      { entityType: 'tasks', ids: [1], patch: { status: 'in_progress' } },
      USER_A,
    );
    expect(res.updatedIds).toEqual([1]);
    const sqliteFindCall = sqliteDb._findAllCalls[sqliteDb._findAllCalls.length - 1];
    expect(sqliteFindCall.opts.order).toEqual([['id', 'ASC']]);
    expect(sqliteFindCall.opts.lock).toBeUndefined();

    // Also omit lock when sequelize.transaction is absent
    const noTxDb = createInMemoryDb({ dialect: 'memory' });
    noTxDb.sequelize = { getDialect: () => 'memory' };
    noTxDb._rows('rd_ipd_tasks').push({
      id: 2,
      task_code: 'T-2',
      project_id: 'P1',
      title: 'NoTx Task',
      status: 'todo',
      priority: 'P1',
      assignee_name: '',
      lock_version: 1,
    });
    const resNoTx = await bulkEditWorkItems(
      noTxDb,
      { entityType: 'tasks', ids: [2], patch: { status: 'done' } },
      USER_A,
    );
    expect(resNoTx.updatedIds).toEqual([2]);
    const noTxFindCall = noTxDb._findAllCalls[noTxDb._findAllCalls.length - 1];
    expect(noTxFindCall.opts.lock).toBeUndefined();
  });

  it('returns exact { updatedIds, skipped, failed } summary for mixed tasks and issues batches', async () => {
    const db = createInMemoryDb();
    db._rows('rd_ipd_tasks').push(
      {
        id: 1,
        task_code: 'TSK-1',
        project_id: 'P1',
        title: '可更新任务',
        status: 'todo',
        priority: 'P1',
        assignee_name: '硬件工程师',
        planned_start: '2026-12-01',
        planned_end: '2026-12-10',
        actual_end: null,
        lock_version: 1,
      },
      {
        id: 2,
        task_code: 'TSK-2',
        project_id: 'P1',
        title: '无需更新任务',
        status: 'done',
        priority: 'P1',
        assignee_name: '硬件工程师',
        planned_start: '2026-12-01',
        planned_end: '2026-12-20',
        actual_end: '2026-12-10',
        lock_version: 3,
      },
      {
        id: 3,
        task_code: 'TSK-3',
        project_id: 'P1',
        title: '开始日期晚于目标截止日',
        status: 'todo',
        priority: 'P1',
        assignee_name: '硬件工程师',
        planned_start: '2026-12-25',
        planned_end: '2026-12-30',
        actual_end: null,
        lock_version: 1,
      },
    );

    const taskRes = await bulkEditWorkItems(
      db,
      {
        entityType: 'tasks',
        ids: [3, 999, 1, 2],
        patch: { status: 'done', dueDate: '2026-12-20' },
      },
      USER_A,
      Date.parse('2026-12-10T10:00:00.000Z'),
    );

    expect(taskRes.updatedIds).toEqual([1]);
    expect(taskRes.skipped).toHaveLength(1);
    expect(taskRes.skipped[0]).toMatchObject({ id: 2, code: 'NO_CHANGE' });
    expect(taskRes.failed.map((f) => ({ id: f.id, code: f.code }))).toEqual([
      { id: 3, code: 'INVALID_TASK_DATES' },
      { id: 999, code: 'NOT_FOUND' },
    ]);
    expect(db._rows('rd_ipd_tasks')[0].lock_version).toBe(2);
    expect(db._rows('rd_ipd_tasks')[0].actual_end).toBe('2026-12-10');
    expect(db._rows('rd_ipd_tasks')[1].lock_version).toBe(3); // skipped not bumped

    // Verify Sequelize model fallback also passes order id ASC and lock UPDATE
    const lastFindAll = db._findAllCalls[db._findAllCalls.length - 1];
    expect(lastFindAll.opts.order).toEqual([['id', 'ASC']]);
    expect(lastFindAll.opts.lock).toBe('UPDATE');

    // Now verify issues state transitions and S0/S1 root_cause guardrail
    db._rows('rd_ipd_issues').push(
      {
        id: 11,
        issue_code: 'ISS-11',
        project_id: 'P1',
        title: 'S2 一般问题可闭环',
        severity: 'S2',
        status: 'verifying',
        owner_name: '测试负责人',
        root_cause: '',
        lock_version: 1,
      },
      {
        id: 12,
        issue_code: 'ISS-12',
        project_id: 'P1',
        title: 'S0 致命问题缺根因不可闭环',
        severity: 'S0',
        status: 'verifying',
        owner_name: '测试负责人',
        root_cause: '',
        lock_version: 1,
      },
      {
        id: 13,
        issue_code: 'ISS-13',
        project_id: 'P1',
        title: '整改中不可直接跳至已闭环',
        severity: 'S2',
        status: 'fixing',
        owner_name: '测试负责人',
        root_cause: '已定位',
        lock_version: 1,
      },
    );

    const issueRes = await bulkEditWorkItems(
      db,
      { entityType: 'issues', ids: [13, 12, 11], patch: { status: 'closed' } },
      USER_A,
    );
    expect(issueRes.updatedIds).toEqual([11]);
    expect(issueRes.failed.map((f) => ({ id: f.id, code: f.code }))).toEqual([
      { id: 12, code: 'ROOT_CAUSE_REQUIRED' },
      { id: 13, code: 'INVALID_ISSUE_TRANSITION' },
    ]);
  });
});

describe('Command Palette Search (SQL injection safe, Top 8 cap, zero PII)', () => {
  it('uses parameterized bind queries and escapes LIKE wildcards on PostgreSQL against SQL injection', async () => {
    const pgDb = createInMemoryDb({ dialect: 'postgres' });
    const malicious = `100%_test'; DROP TABLE rd_projects; --`;

    const res = await searchCommandPalette(pgDb, { q: malicious }, USER_A);
    expect(res.query).toBe(malicious);
    expect(pgDb._sqlCalls.length).toBe(4);

    for (const call of pgDb._sqlCalls) {
      expect(call.sql).not.toContain('DROP TABLE');
      expect(call.sql).toContain('ILIKE $1');
      expect(call.bind?.[0]).toBe(`%100\\%\\_test'; DROP TABLE rd\\_projects; --%`);
      expect(call.bind?.[1]).toBe(8);
    }
    // P2-2: Postgres rd_projects search matches stage column consistently with memory fallback
    const projectsSql = pgDb._sqlCalls.find((c: any) => String(c.sql).includes('"rd_projects"'))?.sql ?? '';
    expect(projectsSql).toContain('COALESCE("stage", \'\') ILIKE $1 ESCAPE');
  });

  it('caps every group at Top 8, hides test projects for non-admins, and strips PII patterns', async () => {
    const db = createInMemoryDb();

    for (let i = 1; i <= 12; i++) {
      db._rows('rd_projects').push({
        id: i,
        work_item_id: `WI-${i}`,
        name: `测量相机项目 ${i}`,
        line_name: '工业测量',
        stage: '开发',
        is_key_project: i <= 2,
        is_test: i === 12,
      });
      db._rows('rd_ipd_tasks').push({
        id: i,
        task_code: `TSK-2026-${String(i).padStart(3, '0')}`,
        project_id: 'WI-1',
        phase: '开发',
        title: `测量阵列校准任务 ${i} 联系 ${'1' + '3'.repeat(10)}`,
        priority: 'P1',
        status: 'in_progress',
        owner_role: '硬件工程师',
      });
      db._rows('rd_ipd_issues').push({
        id: i,
        issue_code: `ISS-2026-${String(i).padStart(3, '0')}`,
        project_id: 'WI-1',
        product_code: 'DEMO5106',
        title: `测量通道异常 ${i} role@example.org`,
        severity: 'S1',
        status: 'open',
      });
      db._rows('rd_plm_parts').push({
        id: i,
        sap_code: `30100${String(i).padStart(3, '0')}`,
        name: `测量 MEMS 传感器模组 ${i}`,
        rev: 'A.1',
        category: '器件',
        reuse_grade: 'CBB 复用',
        lifecycle: '已发布',
      });
    }

    for (const [q, navKey] of [['每日工时', 'timesheet'], ['异常监控', 'insights']]) {
      const { groups } = await searchCommandPalette(db, { q }, USER_A);
      expect(groups.actions).toContainEqual(expect.objectContaining({ title: '前往 · ' + q, navKey }));
    }
    const res = await searchCommandPalette(db, { q: '测量' }, USER_A);
    expect(res.limitPerGroup).toBe(8);
    expect(res.groups.projects).toHaveLength(8);
    expect(res.groups.tasks).toHaveLength(8);
    expect(res.groups.issues).toHaveLength(8);
    expect(res.groups.parts).toHaveLength(8);

    // Zero PII: phone numbers & emails stripped
    expect(res.groups.tasks[0]!.title).not.toContain(('1' + '3'.repeat(10)));
    expect(res.groups.tasks[0]!.title).toContain('[已脱敏]');
    expect(res.groups.issues[0]!.title).not.toContain('role@example.org');

    // Non-admin cannot see is_test project WI-12, admin can
    const nonAdminTestSearch = await searchCommandPalette(db, { q: 'WI-12' }, USER_A);
    expect(nonAdminTestSearch.groups.projects).toHaveLength(0);

    const adminTestSearch = await searchCommandPalette(db, { q: 'WI-12' }, ADMIN_USER);
    expect(adminTestSearch.groups.projects).toHaveLength(1);
    expect(adminTestSearch.groups.projects[0]!.code).toBe('WI-12');
  });

  it('fails closed with 403 when actor has no authorized read role', async () => {
    const db = createInMemoryDb();
    const noRoleActor: PowerUxActor = {
      userId: '505',
      ownerUserId: 505,
      name: '无角色成员',
      roles: [],
    };
    await expect(searchCommandPalette(db, { q: '项目' }, noRoleActor)).rejects.toBeInstanceOf(
      PowerUxServiceError,
    );
    await expect(searchCommandPalette(db, { q: '项目' }, noRoleActor)).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
  });
});
