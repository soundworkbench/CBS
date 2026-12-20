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

import {
  READONLY_REST_COLLECTION_NAMES,
  RESTRICTED_REST_COLLECTION_NAMES,
} from '../src/server/collections';
import { syncMeegleWorkItemsToDb } from '../src/server/ipd-ops/meegle-workitems-sync-service';
import {
  buildMcpDdlStatements,
  createMcpActions,
  ensureMcpTables,
  MCP_COLLECTION_NAMES,
  MCP_LOGGED_IN_ACTION_NAMES,
  MCP_PROTOCOL_VERSION,
  MCP_RESTRICTED_REST_COLLECTION_NAMES,
  MCP_SERVER_INSTRUCTIONS,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  MCP_TOKEN_ACTION_NAMES,
  MCP_TOOLS,
} from '../src/server/mcp';
import { PluginRdWorkbenchServer } from '../src/server/plugin';
import { syncMeegleToDb } from '../src/server/rd-service';
import { RD_BLUEPRINT_ROLES } from '../src/shared/access-control';
import { RD_SHELL_DOMAIN, rdSettingsNavigation } from '../src/shared/shell-domain';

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

/**
 * Hybrid PGlite PG16 + in-memory Sequelize harness:
 * - Real PostgreSQL 16 engine (via PGlite) backs `rd_mcp_api_keys`, `rd_mcp_audit_logs`,
 *   `users`, and `rolesUsers` via `db.sequelize.query(sql, { bind })`, enforcing REAL
 *   PG16 check constraints, unique indexes, `NOW()`, and the append-only immutable trigger!
 * - In-memory Sequelize collections back all 91 NocoBase domain collections (`rd_projects`,
 *   `rd_ipd_tasks`, `rd_business_cases`, `rd_post_launch_reviews`, `rd_node_audit_logs`, etc.)
 *   for fast E2E tool & sync verification.
 */
async function createHybridPgHarness(options?: { nowRef?: { value: number } }) {
  const pg = new PGlite();
  await pg.exec(`
    CREATE TABLE IF NOT EXISTS "users" (
      "id" BIGINT PRIMARY KEY,
      "username" VARCHAR(80) NOT NULL,
      "nickname" VARCHAR(80) NOT NULL,
      "status" VARCHAR(32) NOT NULL DEFAULT 'active'
    );
    CREATE TABLE IF NOT EXISTS "rolesUsers" (
      "userId" BIGINT NOT NULL,
      "roleName" VARCHAR(80) NOT NULL
    );
    -- The inbound sync locks affected tasks in PostgreSQL before accessing the model.
    CREATE TABLE rd_ipd_tasks (
      id BIGSERIAL PRIMARY KEY,
      source_system TEXT,
      external_work_item_id TEXT,
      external_parent_work_item_id TEXT
    );
  `);

  const tables = new Map<string, Array<Record<string, any>>>();
  const collections = new Map<string, any>();
  const aclRules: Array<{ resource: string; actions: string[]; condition: string }> = [];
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
        const list = ensure(name).filter((r) => matchesWhere(r, opts.where));
        return list.map((r) => (opts.raw ? structuredClone(r) : wrap(r)));
      },
      async findOne(opts: Record<string, any> = {}) {
        const hit = ensure(name).find((r) => matchesWhere(r, opts.where));
        return hit ? wrap(hit) : null;
      },
      async count(opts: Record<string, any> = {}) {
        return ensure(name).filter((r) => matchesWhere(r, opts.where)).length;
      },
      async create(values: Record<string, any>) {
        const now = new Date(options?.nowRef?.value ?? Date.now());
        const row = {
          id: values.id ?? seqId++,
          ...structuredClone(values),
          created_at: values.created_at ?? now,
          updated_at: values.updated_at ?? now,
        };
        ensure(name).push(row);
        return wrap(row);
      },
      async bulkCreate(rows: Array<Record<string, any>>) {
        const out = [];
        for (const r of rows) out.push(await this.create(r));
        return out;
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
        const list = ensure(name);
        const kept = list.filter((r) => !matchesWhere(r, opts.where));
        const removed = list.length - kept.length;
        tables.set(name, kept);
        return removed;
      },
    };
  }

  const db: any = {
    sequelize: {
      getDialect: () => 'postgres',
      async query(sql: string, opts?: { bind?: unknown[]; replacements?: Record<string, unknown> }) {
        let finalSql = sql;
        let params: unknown[] = opts?.bind ? [...opts.bind] : [];
        if (opts?.replacements && typeof opts.replacements === 'object') {
          finalSql = sql.replace(/:([a-zA-Z_][a-zA-Z0-9_]*)/g, (_m, key) => {
            params.push(opts.replacements![key]);
            return `$${params.length}`;
          });
        }
        const res = await pg.query(finalSql, params);
        return [res.rows, res];
      },
      async transaction(fn: (tx: unknown) => Promise<any>) {
        return fn({ LOCK: { UPDATE: 'UPDATE' } });
      },
    },
    collection(def: any) {
      const col = {
        name: def.name,
        def: { ...def, fields: [...(def.fields ?? [])] },
        model: makeModel(def.name),
        hasField(fieldName: string) {
          return this.def.fields.some((f: any) => f.name === fieldName);
        },
        setField(fieldName: string, fieldDef: any) {
          if (!this.hasField(fieldName)) this.def.fields.push({ ...fieldDef, name: fieldName });
        },
      };
      collections.set(def.name, col);
      return col;
    },
    getCollection(name: string) {
      if (name === 'rolesUsers') {
        return {
          name,
          model: {
            async findAll(opts: Record<string, any> = {}) {
              const uid = opts?.where?.userId ?? opts?.where?.user_id;
              if (uid === undefined) {
                const res = await pg.query(`SELECT "userId", "roleName" FROM "rolesUsers"`);
                return res.rows;
              }
              const res = await pg.query(
                `SELECT "userId", "roleName" FROM "rolesUsers" WHERE "userId" = $1`,
                [Number(uid)],
              );
              return res.rows;
            },
          },
        };
      }
      if (name === 'users') {
        return {
          name,
          model: {
            async findOne(opts: Record<string, any> = {}) {
              const uid = opts?.where?.id;
              const res = await pg.query(`SELECT * FROM "users" WHERE "id" = $1 LIMIT 1`, [
                Number(uid),
              ]);
              return res.rows[0] ?? null;
            },
          },
        };
      }
      return collections.get(name);
    },
    getRepository(name: string) {
      if (name === 'rolesUsers') {
        return {
          async find({ filter }: any = {}) {
            const uid = filter?.userId ?? filter?.user_id;
            const res = await pg.query(
              `SELECT "userId", "roleName" FROM "rolesUsers" WHERE "userId" = $1`,
              [Number(uid)],
            );
            return res.rows;
          },
        };
      }
      return null;
    },
  };

  let registeredActions: Record<string, any> = {};
  const app: any = {
    db,
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    resourcer: {
      define(def: { name: string; actions: Record<string, any> }) {
        if (def.name === 'rdWorkbench') registeredActions = def.actions;
      },
    },
    acl: {
      allow: vi.fn((resource: string, actions: string[], condition: string) => {
        aclRules.push({ resource, actions, condition });
      }),
    },
    on: vi.fn(),
  };

  const plugin = new PluginRdWorkbenchServer(app);
  await plugin.load();
  await ensureMcpTables(db, app.log);

  // Helper to seed users & DB roles directly in PG16
  const seedUser = async (
    id: number,
    nickname: string,
    roles: string[],
    status = 'active',
  ) => {
    await pg.query(
      `INSERT INTO "users" ("id", "username", "nickname", "status")
       VALUES ($1, $2, $3, $4)
       ON CONFLICT ("id") DO UPDATE SET "nickname" = EXCLUDED."nickname", "status" = EXCLUDED."status"`,
      [id, `user_${id}`, nickname, status],
    );
    await pg.query(`DELETE FROM "rolesUsers" WHERE "userId" = $1`, [id]);
    for (const role of roles) {
      await pg.query(`INSERT INTO "rolesUsers" ("userId", "roleName") VALUES ($1, $2)`, [
        id,
        role,
      ]);
    }
  };

  const setUserRoles = async (id: number, roles: string[]) => {
    await pg.query(`DELETE FROM "rolesUsers" WHERE "userId" = $1`, [id]);
    for (const role of roles) {
      await pg.query(`INSERT INTO "rolesUsers" ("userId", "roleName") VALUES ($1, $2)`, [
        id,
        role,
      ]);
    }
  };

  const invokeAction = async (
    name: string,
    opts: {
      method?: string;
      body?: Record<string, unknown>;
      query?: Record<string, string>;
      headers?: Record<string, string>;
      user?: Record<string, any> | null;
      currentRole?: string;
    } = {},
  ) => {
    const handler = registeredActions[name];
    if (!handler) throw new Error(`Action not registered: ${name}`);
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    const ctx: any = {
      db,
      method: opts.method ?? 'GET',
      headers,
      request: {
        method: opts.method ?? 'GET',
        body: opts.body ?? {},
        query: opts.query ?? {},
        headers,
      },
      action: {
        params: {
          ...(opts.query ?? {}),
          ...(opts.body ? { values: opts.body } : {}),
        },
      },
      state: {
        ...(opts.user ? { currentUser: opts.user } : {}),
        ...(opts.currentRole ? { currentRole: opts.currentRole } : {}),
      },
      status: 200,
      body: undefined,
      set: vi.fn(),
    };
    await handler(ctx, async () => {});
    const rawBody = ctx.body as any;
    const body =
      name !== 'mcp' &&
      rawBody &&
      typeof rawBody === 'object' &&
      'data' in rawBody &&
      !('error' in rawBody)
        ? rawBody.data
        : rawBody;
    return { status: ctx.status as number, body, rawBody };
  };

  const callMcp = async (
    token: string | null,
    rpcPayload: Record<string, unknown>,
    extra: {
      method?: string;
      query?: Record<string, string>;
      headers?: Record<string, string>;
      user?: Record<string, any> | null;
    } = {},
  ) => {
    const headers: Record<string, string> = { ...(extra.headers ?? {}) };
    if (token !== null) {
      headers.authorization = `Bearer ${token}`;
    }
    return invokeAction('mcp', {
      method: extra.method ?? 'POST',
      body: rpcPayload,
      query: extra.query,
      headers,
      user: extra.user,
    });
  };

  return {
    pg,
    db,
    app,
    plugin,
    tables,
    aclRules,
    registeredActions,
    seedUser,
    setUserRoles,
    invokeAction,
    callMcp,
    async close() {
      await pg.close();
    },
  };
}

describe('Track 1: Personal MCP Self-Service Server, Keys & Immutable Audit (#85)', () => {
  it('verifies PG16 idempotent DDL, <=60B identifiers, REST ACL isolation, shell navigation, and immutable audit trigger (42501)', async () => {
    const h = await createHybridPgHarness();
    try {
      // 1. Idempotency: re-running ensureMcpTables succeeds cleanly
      const secondRun = await ensureMcpTables(h.db, h.app.log);
      expect(secondRun.executed).toBe(buildMcpDdlStatements().length);
      expect(secondRun.executed).toBeGreaterThanOrEqual(9);

      // 2. Every PG identifier in DDL is <= 60 bytes
      for (const sql of buildMcpDdlStatements()) {
        for (const match of sql.matchAll(
          /(?:CONSTRAINT|INDEX|FUNCTION|TRIGGER)\s+(?:IF NOT EXISTS\s+)?"([^"]+)"/g,
        )) {
          expect(Buffer.byteLength(match[1], 'utf8')).toBeLessThanOrEqual(60);
        }
      }

      // 3. Security redline: both MCP tables strictly in RESTRICTED_REST_COLLECTION_NAMES and NEVER in READONLY_REST_COLLECTION_NAMES
      for (const tbl of MCP_COLLECTION_NAMES) {
        expect(MCP_RESTRICTED_REST_COLLECTION_NAMES).toContain(tbl);
        expect(RESTRICTED_REST_COLLECTION_NAMES).toContain(tbl);
        expect(READONLY_REST_COLLECTION_NAMES as readonly string[]).not.toContain(tbl);
      }

      // 4. Plugin ACL wiring: `mcp` in public, all 7 management actions strictly in loggedIn
      const publicRule = h.aclRules.find(
        (r) => r.resource === 'rdWorkbench' && r.condition === 'public',
      );
      const loggedInRule = h.aclRules.find(
        (r) => r.resource === 'rdWorkbench' && r.condition === 'loggedIn',
      );
      for (const act of MCP_TOKEN_ACTION_NAMES) {
        expect(publicRule?.actions).toContain(act);
        expect(loggedInRule?.actions).not.toContain(act);
      }
      for (const act of MCP_LOGGED_IN_ACTION_NAMES) {
        expect(loggedInRule?.actions).toContain(act);
        expect(publicRule?.actions).not.toContain(act);
      }

      // 5. Shell navigation: zero new top-level sidebar groups (stays 4), mcp under settings for all workbench roles
      expect(RD_SHELL_DOMAIN.menus).toHaveLength(4);
      const mcpSetting = RD_SHELL_DOMAIN.settings.find((s) => s.key === 'mcp');
      expect(mcpSetting).toEqual({
        key: 'mcp',
        label: 'MCP 接入',
        path: '/plm/settings/mcp',
        scope: 'workbench',
        section: 'tools',
        icon: 'key',
        requiredRoles: [...RD_BLUEPRINT_ROLES],
      });
      const viewerNav = rdSettingsNavigation({
        canManageAccess: false,
        canViewBlueprint: true,
      });
      expect(viewerNav.settings.map((s) => s.key)).toContain('mcp');
      const nonBlueprintNav = rdSettingsNavigation({
        canManageAccess: false,
        canViewBlueprint: false,
      });
      expect(nonBlueprintNav.settings.map((s) => s.key)).not.toContain('mcp');

      // 6. Immutable PG16 audit trigger strictly forbids UPDATE and DELETE with SQLSTATE 42501
      await h.pg.query(
        `INSERT INTO "rd_mcp_audit_logs" ("key_id", "user_id", "tool_name", "action_kind", "status")
         VALUES ('aabbccdd11223344', 101, 'ipd_projects_list', 'read', 'ok')`,
      );
      await expect(
        h.pg.query(
          `UPDATE "rd_mcp_audit_logs" SET "status" = 'denied' WHERE "key_id" = 'aabbccdd11223344'`,
        ),
      ).rejects.toThrow(/append-only|42501/i);
      await expect(
        h.pg.query(`DELETE FROM "rd_mcp_audit_logs" WHERE "key_id" = 'aabbccdd11223344'`),
      ).rejects.toThrow(/append-only|42501/i);
    } finally {
      await h.close();
    }
  }, 30_000);

  it('enforces key lifecycle: one-time plaintext, hash-only DB, masked list, TTL & PII guard, max-10 active limit, self-revoke, and admin governance', async () => {
    const h = await createHybridPgHarness();
    try {
      await h.seedUser(101, '研发成员甲', ['rd_member']);
      await h.seedUser(102, '研发成员乙', ['rd_member']);
      await h.seedUser(201, '系统管理员', ['rd_builder']);

      const user101 = { id: 101, roles: ['rd_member'] };
      const user102 = { id: 102, roles: ['rd_member'] };
      const admin201 = { id: 201, roles: ['rd_builder'] };

      // Anonymous rejected 401
      const anonRes = await h.invokeAction('mcpKeysList');
      expect(anonRes.status).toBe(401);

      for (const role of ['rd_member', 'rd_viewer', 'rd_admin']) {
        await h.setUserRoles(101, [role]);
        const denied = await h.invokeAction('mcpKeyCreate', {
          method: 'POST', user: { id: 101, roles: [role] }, body: { name: '测试终端', ttlDays: 90 },
        });
        expect(denied.status).toBe(403);
      }
      await h.setUserRoles(101, ['rd_builder']);
      // Invalid TTL rejected 400
      const badTtl = await h.invokeAction('mcpKeyCreate', {
        method: 'POST',
        user: user101,
        body: { name: '非法有效期密钥', ttlDays: 7 },
      });
      expect(badTtl.status).toBe(400);
      expect(badTtl.body.code).toBe('INVALID_TTL');

      // Zero-PII check rejects email/phone in key name
      const piiName = await h.invokeAction('mcpKeyCreate', {
        method: 'POST',
        user: user101,
        body: { name: '联系 test@example.com 专用', ttlDays: 90 },
      });
      expect(piiName.status).toBe(400);
      expect(piiName.body.code).toBe('ZERO_PII_VIOLATION');

      // Create valid key -> returns plaintext token ONCE
      const createdRes = await h.invokeAction('mcpKeyCreate', {
        method: 'POST',
        user: user101,
        body: { name: '主力开发终端', ttlDays: 90 },
      });
      expect(createdRes.status).toBe(201);
      expect(createdRes.body.ok).toBe(true);
      expect(createdRes.body.endpointPath).toBe('/mcp');
      const token1: string = createdRes.body.token;
      const key1 = createdRes.body.key;
      expect(token1).toMatch(/^swb_mcp_[a-f0-9]{16}\.[A-Za-z0-9_-]{32,128}$/);
      expect(key1.keyPrefix).toBe(`swb_mcp_${key1.keyId.slice(0, 4)}••••`);
      expect(key1.secretHash).toBeUndefined();
      expect(key1.secret_hash).toBeUndefined();

      // DB stores ONLY sha256 hash, NEVER plaintext token or secret
      const dbRow = (
        await h.pg.query(`SELECT * FROM "rd_mcp_api_keys" WHERE "key_id" = $1`, [key1.keyId])
      ).rows[0] as Record<string, any>;
      expect(dbRow.secret_hash).toMatch(/^sha256:[a-f0-9]{64}$/);
      expect(JSON.stringify(dbRow)).not.toContain(token1);
      expect(JSON.stringify(dbRow)).not.toContain(token1.split('.')[1]);

      // List personal keys: masked, accurate flags
      await h.setUserRoles(101, ['rd_member']);
      const listRes = await h.invokeAction('mcpKeysList', { user: user101 });
      expect(listRes.status).toBe(200);
      expect(listRes.body.items).toHaveLength(1);
      expect(listRes.body.items[0].keyPrefix).toBe(key1.keyPrefix);
      expect(listRes.body.items[0].secretHash).toBeUndefined();
      expect(listRes.body.items[0].secret_hash).toBeUndefined();
      expect(listRes.body.canManageTeam).toBe(false);
      expect(listRes.body.canViewFinancials).toBe(false);
      expect(listRes.body.canWrite).toBe(true);
      expect(listRes.body.endpointPath).toBe('/mcp');

      // User 102 cannot revoke User 101's key
      const crossRevoke = await h.invokeAction('mcpKeyRevoke', {
        method: 'POST',
        user: user102,
        body: { keyId: key1.keyId, reason: '尝试越权吊销' },
      });
      expect(crossRevoke.status).toBe(404);

      // Non-admin blocked 403 on all 3 admin governance actions
      expect((await h.invokeAction('mcpAdminKeysList', { user: user101 })).status).toBe(403);
      expect(
        (
          await h.invokeAction('mcpAdminKeyRevoke', {
            method: 'POST',
            user: user101,
            body: { keyId: key1.keyId },
          })
        ).status,
      ).toBe(403);
      expect((await h.invokeAction('mcpAdminAuditList', { user: user101 })).status).toBe(403);

      await h.setUserRoles(101, ['rd_builder']);
      // Max-10 active keys limit enforced for User 101 (already has 1 -> create 9 more = 10 -> 11th fails 409)
      for (let i = 2; i <= 10; i++) {
        const res = await h.invokeAction('mcpKeyCreate', {
          method: 'POST',
          user: user101,
          body: { name: `终端密钥-${i}`, ttlDays: 30 },
        });
        expect(res.status).toBe(201);
      }
      const eleventh = await h.invokeAction('mcpKeyCreate', {
        method: 'POST',
        user: user101,
        body: { name: '超出上限密钥', ttlDays: 30 },
      });
      expect(eleventh.status).toBe(409);
      expect(eleventh.body.code).toBe('MAX_ACTIVE_KEYS_EXCEEDED');

      await h.setUserRoles(101, ['rd_member']);
      // Self-revoke own key succeeds and frees slot
      const selfRevoke = await h.invokeAction('mcpKeyRevoke', {
        method: 'POST',
        user: user101,
        body: { keyId: key1.keyId, reason: '设备更换吊销' },
      });
      expect(selfRevoke.status).toBe(200);
      expect(selfRevoke.body.key.status).toBe('revoked');

      // User 102 creates a key -> Admin 201 lists all team keys and force-revokes User 102's key
      await h.setUserRoles(102, ['admin']);
      const user102KeyRes = await h.invokeAction('mcpKeyCreate', {
        method: 'POST',
        user: user102,
        body: { name: '协作终端', ttlDays: 180 },
      });
      expect(user102KeyRes.status).toBe(201);
      const user102KeyId = user102KeyRes.body.key.keyId;

      await h.setUserRoles(102, ['rd_member']);
      const adminList = await h.invokeAction('mcpAdminKeysList', { user: admin201 });
      expect(adminList.status).toBe(200);
      expect(adminList.body.summary.total).toBe(11);
      const targetRow = adminList.body.items.find((k: any) => k.keyId === user102KeyId);
      expect(targetRow.userDisplayName).toBe('研发成员乙');
      expect(targetRow.userRoles).toEqual(['rd_member']);
      expect(targetRow.secretHash).toBeUndefined();

      const adminRevoke = await h.invokeAction('mcpAdminKeyRevoke', {
        method: 'POST',
        user: admin201,
        body: { keyId: user102KeyId, reason: '安全合规强制吊销' },
      });
      expect(adminRevoke.status).toBe(200);
      expect(adminRevoke.body.key.status).toBe('revoked');
      expect(adminRevoke.body.key.revokedBy).toBe('201');

      // Admin audit list records `admin_revoke`
      const adminAudit = await h.invokeAction('mcpAdminAuditList', {
        user: admin201,
        query: { actionKind: 'admin_revoke' },
      });
      expect(adminAudit.status).toBe(200);
      expect(
        adminAudit.body.items.some(
          (a: any) =>
            a.keyId === user102KeyId &&
            a.actionKind === 'admin_revoke' &&
            a.status === 'ok',
        ),
      ).toBe(true);
    } finally {
      await h.close();
    }
  }, 30_000);

  it('rejects revoked, expired, malformed, query-token, and session-only requests with 401 and supports Streamable HTTP protocol', async () => {
    const h = await createHybridPgHarness();
    try {
      await h.seedUser(101, '研发成员甲', ['rd_member']);
      const user101 = { id: 101, roles: ['rd_member'] };

      await h.setUserRoles(101, ['rd_builder']);
      const created = await h.invokeAction('mcpKeyCreate', {
        method: 'POST',
        user: user101,
        body: { name: '协议测试密钥', ttlDays: 90 },
      });
      await h.setUserRoles(101, ['rd_member']);
      const token: string = created.body.token;
      const keyId: string = created.body.key.keyId;

      // 1. Missing Bearer (even with logged-in cookie/session + forged X-Role: root!) -> 401
      const noBearer = await h.callMcp(
        null,
        { jsonrpc: '2.0', id: 1, method: 'initialize' },
        { user: { id: 101, roles: ['root'] }, headers: { 'x-role': 'root', cookie: 'sid=fake' } },
      );
      expect(noBearer.status).toBe(401);

      // 2. Query token rejected 401 even if Bearer header also supplied
      const queryTok = await h.callMcp(
        token,
        { jsonrpc: '2.0', id: 2, method: 'initialize' },
        { query: { token } },
      );
      expect(queryTok.status).toBe(401);
      expect(queryTok.body.error.data.code).toBe('QUERY_TOKEN_FORBIDDEN');

      // 3. Wrong secret rejected 401
      const wrongSecret = await h.callMcp(
        `swb_mcp_${keyId}.${'A'.repeat(43)}`,
        { jsonrpc: '2.0', id: 3, method: 'initialize' },
      );
      expect(wrongSecret.status).toBe(401);
      expect(wrongSecret.body.error.data.code).toBe('INVALID_API_KEY');

      // 4. Valid initialize / notifications/initialized / ping
      const initRes = await h.callMcp(token, {
        jsonrpc: '2.0',
        id: 10,
        method: 'initialize',
        params: { protocolVersion: MCP_PROTOCOL_VERSION, clientInfo: { name: 'test', version: '1.0' } },
      });
      expect(initRes.status).toBe(200);
      expect(initRes.body.result.protocolVersion).toBe(MCP_PROTOCOL_VERSION);
      expect(initRes.body.result.capabilities).toEqual({ tools: {} });
      expect(initRes.body.result.capabilities.prompts).toBeUndefined();
      expect(initRes.body.result.capabilities.elicitation).toBeUndefined();
      expect(initRes.body.result.serverInfo).toEqual({
        name: MCP_SERVER_NAME,
        version: MCP_SERVER_VERSION,
      });
      expect(Buffer.byteLength(initRes.body.result.instructions, 'utf8')).toBeLessThan(2048);
      expect(initRes.body.result.instructions).toBe(MCP_SERVER_INSTRUCTIONS);

      const notifRes = await h.callMcp(token, {
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      });
      expect(notifRes.status).toBe(202);

      const pingRes = await h.callMcp(token, { jsonrpc: '2.0', id: 11, method: 'ping' });
      expect(pingRes.status).toBe(200);
      expect(pingRes.body.result).toEqual({});

      // Disabled method prompts/list rejected cleanly
      const promptsRes = await h.callMcp(token, {
        jsonrpc: '2.0',
        id: 12,
        method: 'prompts/list',
      });
      expect(promptsRes.body.error.code).toBe(-32601);

      // Usage telemetry incremented
      const afterUse = (
        await h.pg.query(
          `SELECT "call_count", "last_used_at" FROM "rd_mcp_api_keys" WHERE "key_id" = $1`,
          [keyId],
        )
      ).rows[0] as Record<string, any>;
      expect(Number(afterUse.call_count)).toBeGreaterThanOrEqual(3);
      expect(afterUse.last_used_at).not.toBeNull();

      // 5. Revoke key -> IMMEDIATELY rejected 401 on next /mcp request
      await h.invokeAction('mcpKeyRevoke', {
        method: 'POST',
        user: user101,
        body: { keyId, reason: '即时失效验证' },
      });
      const afterRevoke = await h.callMcp(token, {
        jsonrpc: '2.0',
        id: 13,
        method: 'tools/list',
      });
      expect(afterRevoke.status).toBe(401);
      expect(afterRevoke.body.error.data.code).toBe('KEY_REVOKED');

      // 6. Expired key -> IMMEDIATELY rejected 401 on /mcp
      await h.setUserRoles(101, ['rd_builder']);
      const created2 = await h.invokeAction('mcpKeyCreate', {
        method: 'POST',
        user: user101,
        body: { name: '过期测试密钥', ttlDays: 30 },
      });
      await h.setUserRoles(101, ['rd_member']);
      const token2: string = created2.body.token;
      const keyId2: string = created2.body.key.keyId;
      await h.pg.query(
        `UPDATE "rd_mcp_api_keys"
         SET "created_at" = NOW() - INTERVAL '40 days',
             "expires_at" = NOW() - INTERVAL '1 day'
         WHERE "key_id" = $1`,
        [keyId2],
      );
      const afterExpire = await h.callMcp(token2, {
        jsonrpc: '2.0',
        id: 14,
        method: 'tools/list',
      });
      expect(afterExpire.status).toBe(401);
      expect(afterExpire.body.error.data.code).toBe('KEY_EXPIRED');
    } finally {
      await h.close();
    }
  }, 30_000);

  it('enforces live DB RBAC inheritance (instant write revocation on downgrade) and strict financial isolation + hard-blocked redlines', async () => {
    const h = await createHybridPgHarness();
    try {
      await h.seedUser(301, '普通研发成员', ['rd_member', 'planning_reader']);
      await h.seedUser(302, '财务高管管理员', ['admin', 'biz_exec']);

      // Seed one business case & one PLR row
      await h.db.getCollection('rd_business_cases').model.create({
        id: 1,
        project_id: 1,
        project_code: 'PRJ-FIN-01',
        title: '高密商业论证',
        product_line: '核心产线',
        scenario: 'base',
        status: 'draft',
        lock_version: 1,
      });
      await h.db.getCollection('rd_post_launch_reviews').model.create({
        id: 1,
        project_id: 1,
        review_window: '6M',
        verdict: 'on_track',
        lock_version: 1,
      });

      await h.setUserRoles(301, ['rd_builder']);
      const memberKeyRes = await h.invokeAction('mcpKeyCreate', {
        method: 'POST',
        user: { id: 301, roles: ['rd_member', 'planning_reader'] },
        body: { name: '成员测试密钥', ttlDays: 90 },
      });
      await h.setUserRoles(301, ['rd_member', 'planning_reader']);
      const memberToken: string = memberKeyRes.body.token;
      const memberKeyId: string = memberKeyRes.body.key.keyId;

      const adminKeyRes = await h.invokeAction('mcpKeyCreate', {
        method: 'POST',
        user: { id: 302, roles: ['admin', 'biz_exec'] },
        body: { name: '管理员测试密钥', ttlDays: 90 },
      });
      const adminToken: string = adminKeyRes.body.token;

      // 1. Financial isolation: {rd_member, planning_reader} CANNOT see financial tools in tools/list
      const memberToolsRes = await h.callMcp(memberToken, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
      });
      expect(memberToolsRes.status).toBe(200);
      const memberToolNames = memberToolsRes.body.result.tools.map((t: any) => t.name);
      expect(memberToolNames).toContain('ipd_projects_list');
      expect(memberToolNames).toContain('ipd_task_update');
      expect(memberToolNames).not.toContain('biz_cases_list');
      expect(memberToolNames).not.toContain('biz_case_get');
      expect(memberToolNames).not.toContain('biz_plr_list');

      // Direct tools/call to biz_cases_list & biz_plr_list returns 403 denied + writes audit log
      for (const finTool of ['biz_cases_list', 'biz_case_get', 'biz_plr_list']) {
        const finCall = await h.callMcp(
          memberToken,
          {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: finTool, arguments: finTool === 'biz_case_get' ? { id: 1 } : {} },
          },
          // Forged X-Role header MUST be ignored
          { headers: { 'x-role': 'biz_exec' } },
        );
        expect(finCall.status).toBe(403);
        expect(finCall.body.error.data.code).toBe('FORBIDDEN_FINANCIAL_ROLE');
      }

      const memberAudits = await h.invokeAction('mcpAuditList', {
        user: { id: 301, roles: ['rd_member', 'planning_reader'] },
        query: { status: 'denied' },
      });
      expect(memberAudits.status).toBe(200);
      expect(memberAudits.body.items.map((i: any) => i.toolName)).toEqual(
        expect.arrayContaining(['biz_cases_list', 'biz_case_get', 'biz_plr_list']),
      );

      // 2. Admin with financial role CAN see and call financial tools
      const adminToolsRes = await h.callMcp(adminToken, {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/list',
      });
      const adminToolNames = adminToolsRes.body.result.tools.map((t: any) => t.name);
      expect(MCP_TOOLS).toHaveLength(47);
      expect(adminToolNames.some((name: string) => name.startsWith('rd_pre_research_'))).toBe(false);
      const denied = await h.callMcp(adminToken, {
        jsonrpc: '2.0', id: 31, method: 'tools/call',
        params: { name: 'rd_pre_research_list_topics', arguments: { userId: 301 } },
      });
      expect(denied.status).toBe(403);
      expect(denied.body.error.data.code).toBe('FORBIDDEN');
      expect(adminToolNames).toContain('biz_cases_list');
      expect(adminToolNames).toContain('biz_case_get');
      expect(adminToolNames).toContain('biz_plr_list');

      const adminFinCall = await h.callMcp(adminToken, {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'biz_cases_list', arguments: {} },
      });
      expect(adminFinCall.status).toBe(200);
      expect(adminFinCall.body.result.isError).toBe(false);
      expect(adminFinCall.body.result.structuredContent.total).toBe(1);

      const adminPlrCall = await h.callMcp(adminToken, {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'biz_plr_list', arguments: {} },
      });
      expect(adminPlrCall.status).toBe(200);
      expect(adminPlrCall.body.result.structuredContent.total).toBe(1);

      // 3. Hard-blocked redlines NEVER exist even for admin, and direct calls return 403 + denied audit
      for (const tool of MCP_TOOLS) {
        expect(tool.name).not.toMatch(/delete|drop|remove|access|role|allowlist|sunset|mcp_key/i);
      }
      for (const blocked of [
        'deleteIpdTask',
        'ipd_task_delete',
        'accessMemberRolesUpdate',
        'mcpKeyCreate',
        'sunsetCommand',
        'unknown_evil_tool',
      ]) {
        const res = await h.callMcp(adminToken, {
          jsonrpc: '2.0',
          id: 6,
          method: 'tools/call',
          params: { name: blocked, arguments: {} },
        });
        expect(res.status).toBe(403);
        expect(res.body.error.data.code).toBe('TOOL_BLOCKED_OR_UNKNOWN');
      }

      // 4. Live DB RBAC downgrade: remove write role (rd_member -> rd_viewer) on existing key!
      await h.setUserRoles(301, ['rd_viewer']);
      const downgradedList = await h.callMcp(memberToken, {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/list',
      });
      const downgradedNames = downgradedList.body.result.tools.map((t: any) => t.name);
      expect(downgradedNames).toContain('ipd_projects_list');
      expect(downgradedNames).not.toContain('ipd_task_update');
      expect(downgradedNames).not.toContain('ipd_project_update');
      expect(downgradedNames).not.toContain('ipd_task_create');

      const blockedWrite = await h.callMcp(
        memberToken,
        {
          jsonrpc: '2.0',
          id: 8,
          method: 'tools/call',
          params: {
            name: 'ipd_task_update',
            arguments: { id: 1, lockVersion: 1, title: '越权编辑' },
          },
        },
        { headers: { 'x-role': 'rd_member' } },
      );
      expect(blockedWrite.status).toBe(403);
      expect(blockedWrite.body.error.data.code).toBe('FORBIDDEN_WRITE_ROLE');

      // Audit recorded `denied` for the downgraded key
      const deniedWriteRows = (
        await h.pg.query(
          `SELECT * FROM "rd_mcp_audit_logs"
           WHERE "key_id" = $1 AND "tool_name" = 'ipd_task_update' AND "status" = 'denied'`,
          [memberKeyId],
        )
      ).rows;
      expect(deniedWriteRows.length).toBeGreaterThanOrEqual(1);

      await h.setUserRoles(301, ['planning_reader']);
      const crossDomain = await h.callMcp(memberToken, { jsonrpc: '2.0', id: 10, method: 'tools/list' });
      expect(crossDomain.status).toBe(403);
      expect(crossDomain.body.error.data.code).toBe('FORBIDDEN_READ_ROLE');

      // 5. Removing ALL roles in DB immediately blocks even read calls (fail-closed 403)
      await h.setUserRoles(301, []);
      const noRolesRes = await h.callMcp(memberToken, {
        jsonrpc: '2.0',
        id: 9,
        method: 'tools/list',
      });
      expect(noRolesRes.status).toBe(403);
      expect(noRolesRes.body.error.data.code).toBe('FORBIDDEN_NO_ROLES');
    } finally {
      await h.close();
    }
  }, 30_000);

  it('persists MCP ipd_project_update and ipd_task_update on synced meegle records, populates local_edited_fields, writes dual audits, invalidates RdReadCache, and survives subsequent Meegle syncs verbatim', async () => {
    const h = await createHybridPgHarness();
    try {
      await h.seedUser(401, '研发工程师', ['rd_member']);
      const member = { id: 401, roles: ['rd_member'] };

      // 1. Seed a synced `meegle` project via syncMeegleToDb
      const makeSyncProjPayload = (overrides: { name: string; line: string; stage: string; rel: string }) => ({
        mode: 'full' as const,
        today: '2026-12-16',
        fetchedAt: '2026-12-16T01:00:00.000Z',
        projects: [
          {
            id: 'SYNC-PRJ-85', project_members: ['研发工程师'],
            n: overrides.name,
            tpl: '产品开发流程',
            st: overrides.stage,
            fin: 0,
            ln: overrides.line,
            lv: '产品线级',
            rt: 30,
            up: '2026-12-16',
            tst: 0,
            hasWf: 0,
            ws: null,
            rel: overrides.rel,
            od: 0,
          },
        ],
        roadmap: [
          {
            id: 'SYNC-PRJ-85',
            n: overrides.name,
            sn: overrides.name,
            ln: overrides.line,
            lv: '产品线级',
            st: overrides.stage,
            rt: 30,
            doing: [],
            rel: overrides.rel,
            pvt: '2026-08-15',
            dvt: '2026-07-15',
            dlv: '2026-09-15',
            od: 0,
            left: 90,
            hasWf: 0,
          },
        ],
        workflows: {},
      });
      await syncMeegleToDb(
        h.db,
        makeSyncProjPayload({
          name: '初始同步项目名',
          line: '仪器产线',
          stage: '概念',
          rel: '2026-09-30',
        }),
        Date.now(),
      );

      // 2. Seed a synced `meegle` task via syncMeegleWorkItemsToDb
      await syncMeegleWorkItemsToDb(
        h.db,
        {
          fetchedAt: '2026-12-16T01:00:00.000Z',
          tasks: [
            {
              externalWorkItemId: 'MEEGLE-TASK-8501',
              externalItemType: '04',
              projectId: 'SYNC-PRJ-85',
              title: '初始同步任务标题',
              phase: '概念',
              taskType: 'dev',
              priority: 'P1',
              status: 'todo',
              ownerRole: '硬件工程师',
              assigneeName: '硬件甲',
              plannedEnd: '2026-07-01',
            },
          ],
        },
        Date.now(),
      );

      // Prime RdReadCache & SnapshotCache before MCP mutations
      const snapBefore = await h.invokeAction('snapshot', {
        user: member,
        query: { view: 'projects' },
      });
      expect(snapBefore.status).toBe(200);
      expect(snapBefore.body.projects[0].n).toBe('初始同步项目名');

      const tasksBefore = await h.invokeAction('ipdTasksList', {
        user: member,
        query: { projectId: 'SYNC-PRJ-85' },
      });
      expect(tasksBefore.status).toBe(200);
      expect(tasksBefore.body.flat).toHaveLength(1);
      const syncedTask = tasksBefore.body.flat[0];
      expect(syncedTask.title).toBe('初始同步任务标题');
      expect(syncedTask.sourceSystem).toBe('meegle');

      // Create personal MCP key
      await h.setUserRoles(401, ['rd_builder']);
      const keyRes = await h.invokeAction('mcpKeyCreate', {
        method: 'POST',
        user: member,
        body: { name: '同步防覆盖测试密钥', ttlDays: 90 },
      });
      await h.setUserRoles(401, ['rd_member']);
      const token: string = keyRes.body.token;
      const keyId: string = keyRes.body.key.keyId;

      // 3. Call MCP `ipd_project_update` on the synced meegle project
      const projUpdateRes = await h.callMcp(token, {
        jsonrpc: '2.0',
        id: 20,
        method: 'tools/call',
        params: {
          name: 'ipd_project_update',
          arguments: {
            projectId: 'SYNC-PRJ-85',
            expectedLockVersion: 1,
            name: 'MCP 修改后的项目名称',
            stage: '开发',
          },
        },
      });
      expect(projUpdateRes.status).toBe(200);
      expect(projUpdateRes.body.result.isError).toBe(false);
      const updatedProj = projUpdateRes.body.result.structuredContent.project;
      expect(updatedProj.name).toBe('MCP 修改后的项目名称');
      expect(updatedProj.stage).toBe('开发');
      expect(updatedProj.lockVersion).toBe(2);
      expect(updatedProj.localEditedFields).toEqual(expect.arrayContaining(['name', 'stage']));

      // Verify SnapshotCache invalidated immediately -> web snapshot sees MCP edit!
      const snapAfter = await h.invokeAction('snapshot', {
        user: member,
        query: { view: 'projects' },
      });
      expect(snapAfter.body.projects[0].n).toBe('MCP 修改后的项目名称');
      expect(snapAfter.body.projects[0].st).toBe('开发');

      // 4. Call MCP `ipd_task_update` on the synced meegle task
      const taskUpdateRes = await h.callMcp(token, {
        jsonrpc: '2.0',
        id: 21,
        method: 'tools/call',
        params: {
          name: 'ipd_task_update',
          arguments: {
            id: syncedTask.id,
            lockVersion: syncedTask.lockVersion,
            title: 'MCP 修改后的任务标题',
            status: 'in_progress',
          },
        },
      });
      expect(taskUpdateRes.status).toBe(200);
      expect(taskUpdateRes.body.result.isError).toBe(false);
      const updatedTask = taskUpdateRes.body.result.structuredContent;
      expect(updatedTask.title).toBe('MCP 修改后的任务标题');
      expect(updatedTask.status).toBe('in_progress');
      expect(updatedTask.lockVersion).toBe(2);
      expect(updatedTask.localEditedFields).toEqual(expect.arrayContaining(['title', 'status']));

      // Verify RdReadCache invalidated immediately -> web ipdTasksList sees MCP edit!
      const tasksAfter = await h.invokeAction('ipdTasksList', {
        user: member,
        query: { projectId: 'SYNC-PRJ-85' },
      });
      expect(tasksAfter.body.flat[0].title).toBe('MCP 修改后的任务标题');
      expect(tasksAfter.body.flat[0].status).toBe('in_progress');

      // 5. Verify DUAL audit trails: rd_mcp_audit_logs + rd_node_audit_logs (source_channel='mcp')
      const mcpAudits = (
        await h.pg.query(
          `SELECT "tool_name", "action_kind", "target_entity", "target_id", "status"
           FROM "rd_mcp_audit_logs"
           WHERE "key_id" = $1 AND "tool_name" IN ('ipd_project_update', 'ipd_task_update')`,
          [keyId],
        )
      ).rows as Array<Record<string, any>>;
      expect(mcpAudits).toHaveLength(2);
      expect(mcpAudits.every((a) => a.status === 'ok' && a.action_kind === 'write')).toBe(true);

      const nodeAudits = await h.db
        .getCollection('rd_node_audit_logs')
        .model.findAll({ where: { project_work_item_id: 'SYNC-PRJ-85' } });
      const mcpNodeAudits = nodeAudits
        .map((r: any) => r.toJSON())
        .filter((r: any) => r.source_channel === 'mcp');
      expect(mcpNodeAudits.map((r: any) => r.action)).toEqual(
        expect.arrayContaining(['mcp_project_updated', 'mcp_task_updated']),
      );

      await h.db.getCollection('rd_projects').model.create({
        work_item_id: 'PRIVATE', name: '隔离项目', project_members: ['其他成员'], lock_version: 1,
      });
      const other = await h.db.getCollection('rd_ipd_tasks').model.create({
        project_id: 'PRIVATE', task_code: 'PRIVATE-TASK', title: '其他任务', lock_version: 1,
      });
      const call = (name: string, args: object) => h.callMcp(token, {
        jsonrpc: '2.0', id: 19, method: 'tools/call', params: { name, arguments: args },
      });
      const list = await call('ipd_projects_list', {});
      expect(list.body.result.structuredContent.items.map((p: any) => p.id)).toEqual(['SYNC-PRJ-85']);
      expect(JSON.stringify((await call('ipd_tasks_list', {})).body)).not.toContain('PRIVATE-TASK');
      expect((await call('ipd_project_detail', { projectId: 'PRIVATE' })).status).toBe(403);
      expect((await call('ipd_task_update', { id: other.id, title: '拒绝修改', lockVersion: 1 })).status).toBe(403);
      expect((await h.db.getCollection('rd_ipd_tasks').model.findOne({ where: { id: other.id } })).title).toBe('其他任务');

      // 6. Subsequent inbound Meegle sync MUST preserve MCP-edited fields verbatim while updating unedited fields!
      await syncMeegleToDb(
        h.db,
        makeSyncProjPayload({
          name: '上游飞书试图覆盖的名称',
          line: '新上游产品线',
          stage: '计划',
          rel: '2026-12-31',
        }),
        Date.now(),
      );

      await syncMeegleWorkItemsToDb(
        h.db,
        {
          fetchedAt: '2026-12-16T02:00:00.000Z',
          tasks: [
            {
              externalWorkItemId: 'MEEGLE-TASK-8501',
              externalItemType: '04',
              projectId: 'SYNC-PRJ-85',
              title: '上游飞书试图覆盖的任务名',
              phase: '开发',
              taskType: 'dev',
              priority: 'P0',
              status: 'todo',
              ownerRole: '硬件工程师',
              assigneeName: '硬件甲',
              plannedEnd: '2026-08-01',
            },
          ],
        },
        Date.now(),
      );

      const projAfterSync = (
        await h.db.getCollection('rd_projects').model.findOne({
          where: { work_item_id: 'SYNC-PRJ-85' },
        })
      ).toJSON();
      // MCP-edited fields preserved verbatim!
      expect(projAfterSync.name).toBe('MCP 修改后的项目名称');
      expect(projAfterSync.stage).toBe('开发');
      // Non-edited upstream field updated normally!
      expect(projAfterSync.line_name).toBe('新上游产品线');

      const taskAfterSync = (
        await h.db.getCollection('rd_ipd_tasks').model.findOne({
          where: { id: syncedTask.id },
        })
      ).toJSON();
      // MCP-edited fields preserved verbatim!
      expect(taskAfterSync.title).toBe('MCP 修改后的任务标题');
      expect(taskAfterSync.status).toBe('in_progress');
      // Non-edited upstream field updated normally!
      expect(taskAfterSync.priority).toBe('P0');
    } finally {
      await h.close();
    }
  }, 30_000);

  it('scopes ipd_timesheet_log/list strictly to caller userId and enforces tool execution timeout (< 60s)', async () => {
    const h = await createHybridPgHarness();
    try {
      await h.seedUser(501, '工程师甲', ['rd_member']);
      await h.seedUser(502, '工程师乙', ['rd_member', 'admin']);

      await h.setUserRoles(501, ['rd_builder']);
      const key501 = (
        await h.invokeAction('mcpKeyCreate', {
          method: 'POST',
          user: { id: 501, roles: ['rd_member'] },
          body: { name: '工时测试甲', ttlDays: 90 },
        })
      ).body.token as string;
      await h.setUserRoles(501, ['rd_member']);
      const key502 = (
        await h.invokeAction('mcpKeyCreate', {
          method: 'POST',
          user: { id: 502, roles: ['rd_member', 'admin'] },
          body: { name: '工时测试乙', ttlDays: 90 },
        })
      ).body.token as string;

      await h.db.getCollection('rd_projects').model.create({
        work_item_id: 'NAT-TS-01', project_members: ['工程师甲'],
      });
      // User 501 logs own timesheet via MCP
      const logRes = await h.callMcp(key501, {
        jsonrpc: '2.0',
        id: 30,
        method: 'tools/call',
        params: {
          name: 'ipd_timesheet_log',
          arguments: {
            entryDate: '2026-12-16',
            projectId: 'NAT-TS-01',
            projectName: '声学算法验证',
            department: '算法部',
            workType: 'coding',
            category: 'normal',
            hours: 4,
            onsiteType: 'none',
            transitHours: 0,
            summary: '完成固件联调',
          },
        },
      });
      expect(logRes.status).toBe(200);
      expect(logRes.body.result.isError).toBe(false);
      const tsId = logRes.body.result.structuredContent.id;

      // User 502 (even with admin role) cannot see User 501's timesheet via MCP ipd_timesheet_list
      const list502 = await h.callMcp(key502, {
        jsonrpc: '2.0',
        id: 31,
        method: 'tools/call',
        params: { name: 'ipd_timesheet_list', arguments: {} },
      });
      expect(list502.status).toBe(200);
      expect(list502.body.result.structuredContent.total).toBe(0);

      // User 502 cannot edit User 501's timesheet via MCP ipd_timesheet_log (strict caller userId scope -> 403)
      const crossEdit = await h.callMcp(key502, {
        jsonrpc: '2.0',
        id: 32,
        method: 'tools/call',
        params: {
          name: 'ipd_timesheet_log',
          arguments: { id: tsId, lockVersion: 1, hours: 8 },
        },
      });
      expect(crossEdit.status).toBe(403);

      // Verify timeout enforcement (< 60s) via custom short toolTimeoutMs
      const slowActions = createMcpActions(
        {
          ...h.db,
          getCollection(name: string) {
            if (name === 'rd_ipd_tasks') {
              return {
                model: {
                  findAll: () => new Promise((resolve) => setTimeout(() => resolve([]), 400)),
                },
              };
            }
            return h.db.getCollection(name);
          },
        } as any,
        { toolTimeoutMs: 100 },
      );
      const timeoutCtx: any = {
        db: h.db,
        method: 'POST',
        headers: { authorization: `Bearer ${key501}` },
        request: {
          method: 'POST',
          headers: { authorization: `Bearer ${key501}` },
          query: {},
          body: {
            jsonrpc: '2.0',
            id: 33,
            method: 'tools/call',
            params: { name: 'ipd_tasks_list', arguments: {} },
          },
        },
        state: {},
        status: 200,
        body: undefined,
      };
      await slowActions.mcp(timeoutCtx, async () => {});
      expect(timeoutCtx.status).toBe(504);
      expect(timeoutCtx.body.error.data.code).toBe('MCP_TOOL_TIMEOUT');
    } finally {
      await h.close();
    }
  }, 30_000);
});
