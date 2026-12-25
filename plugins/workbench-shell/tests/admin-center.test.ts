import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serverMcpRegistry, serverWorkbenchRegistry, visibleDomains, WorkbenchShellPlugin, type HostApp, type HostDatabase } from '../src/server';
import { allowlistTable } from '../src/server/admin-allowlist';
import type { AdminDriftAudit } from '../src/shared/admin-drift';
import type { AdminPlatformOverview } from '../src/shared/admin-platform';
import { GOVERNANCE } from '../src/server/admin-center';
import { shellOrganization } from '../src/shared/catalog';

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const sql of databases.splice(0)) sql.close();
});

const next = async () => undefined;
const actions = ['adminListRoles', 'adminListMembers', 'adminSetMemberRoles', 'adminListAllowlist',
  'adminUpsertAllowlist', 'adminToggleAllowlist', 'adminAuditOverview', 'adminPlatformOverview',
  'adminDriftAudit', 'adminUpsertRoleException', 'adminRevokeRoleException'];
const setRoles = 'adminSetMemberRoles';
const save = 'adminUpsertAllowlist';
const toggle = 'adminToggleAllowlist';
const list = 'adminListAllowlist';
const email = { identifierType: 'email', identifierValue: ' Sample@Example.org ', defaultRole: 'rd_member' };
type Field = { name: string; type: string; primaryKey?: boolean; allowNull: boolean };
type Grant = { userId: string; roleName: string; default: boolean };

async function fixture(withList = true, findPlugins?: (options: object) => Promise<object[]>) {
  const sql = new DatabaseSync(':memory:');
  databases.push(sql);
  sql.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,username TEXT,nickname TEXT,status TEXT);
    INSERT INTO users VALUES (1,'first','One','active'),(2,'second','Two','active'),(3,'third','Three','active'),
      (4,'fourth','Four','disabled');
    CREATE TABLE rolesUsers(userId INTEGER, roleName TEXT,"default" INTEGER, PRIMARY KEY(userId,roleName));
    INSERT INTO rolesUsers VALUES (1,'root',1),(2,'admin',1),(2,'member',0),(3,'rd_viewer',1),(3,'planning_reader',0);
  `);
  if (withList) sql.exec(`CREATE TABLE "${allowlistTable()}" (
    id INTEGER PRIMARY KEY, identifier_type TEXT NOT NULL, identifier_value TEXT UNIQUE NOT NULL, default_role TEXT NOT NULL,
    status TEXT NOT NULL,lock_version INTEGER NOT NULL, updated_by_user_id INTEGER,updated_at TEXT,created_at TEXT)`);
  const grants = (id: string) => sql.prepare('SELECT * FROM rolesUsers WHERE userId=? ORDER BY roleName').all(id);
  const grantPages: SQLInputValue[][] = [];
  const createdRoles = new Map<string, { name: string; title: string }>();
  const definitions = new Map<string, Field[]>();
  const db = {
    collection({ name, fields }: { name: string; fields: Field[] }) {
      definitions.set(name, fields);
      return { model: {} };
    },
    getCollection(name: string) {
      if (name === 'applicationPlugins') return { model: { findAll: findPlugins } };
      if (name === 'users') return { model: {
        rawAttributes: { status: {} },
        async findAll({ attributes }: { attributes: string[] }) {
          expect(attributes).toEqual(['id', 'username', 'nickname', 'status']);
          return sql.prepare('SELECT * FROM users ORDER BY id').all().map(row =>
            ({ ...row, passwordHash: 'hidden', accessToken: 'hidden', secret: 'hidden' }));
        },
      } };
      if (name === 'roles') return { model: { findAll: async () => [
        ...['admin', 'root', 'member', 'rd_viewer', 'planning_reader', 'qms_admin', 'insights_reader', 'hub_editor', 'crm_sales', 'crm_global_viewer']
          .map(name => ({ name, title: name, config: 'hidden' })), ...createdRoles.values(),
      ] } };
      if (name === 'rolesUsers') return { model: {
        async findAll({ where }: { where?: { userId: string | SQLInputValue[] } }) {
          if (!where) return sql.prepare('SELECT * FROM rolesUsers').all();
          if (!Array.isArray(where.userId)) return grants(where.userId);
          grantPages.push(where.userId);
          const placeholders = where.userId.map(() => '?').join(',');
          return sql.prepare(`SELECT userId, roleName FROM rolesUsers WHERE userId IN (${placeholders})`).all(...where.userId);
        },
        async create(row: Grant, opts: object) {
          expect(opts).toHaveProperty('transaction');
          sql.prepare('INSERT INTO rolesUsers VALUES(?,?,?)').run(row.userId, row.roleName, Number(row.default));
        },
        async destroy({ where }: { where: Grant }) {
          return sql.prepare('DELETE FROM rolesUsers WHERE userId=? AND roleName=?').run(where.userId, where.roleName).changes;
        },
        async update(row: Grant, { where }: { where: Grant }) {
          sql.prepare('UPDATE rolesUsers SET "default"=? WHERE userId=? AND roleName=?')
            .run(Number(row.default), where.userId, where.roleName);
        },
      } };
      return { model: { async sync() {
        const columns = definitions.get(name)!.map(f => [
          f.name, ['bigInt', 'integer'].includes(f.type) ? 'INTEGER' : 'TEXT',
          f.primaryKey ? 'PRIMARY KEY' : '', f.allowNull ? '' : 'NOT NULL',
        ].join(' '));
        sql.exec('CREATE TABLE IF NOT EXISTS ' + name + '(' + columns.join(',') + ')');
      } } };
    },
    getRepository(name: string) {
      if (name === 'roles') return {
        findOne: async ({ filterByTk }: { filterByTk: string }) => createdRoles.get(filterByTk),
        async create({ values }: { values: { name: string; title: string } }) {
          if (createdRoles.has(values.name)) throw new Error('Duplicate role');
          createdRoles.set(values.name, values);
        },
      };
      if (name === 'users') return { findOne: async ({ filterByTk }: { filterByTk: string }) =>
        sql.prepare('SELECT id,nickname FROM users WHERE id=?').get(filterByTk) };
      if (name !== 'rolesUsers') throw new Error('Invalid repository');
      return { find: async ({ filter }: { filter: Grant }) => grants(filter.userId) };
    },
    sequelize: {
      getDialect: () => 'sqlite',
      async query(statement: string, { bind = [], transaction }: { bind?: SQLInputValue[]; transaction?: object } = {}) {
        if (/^(INSERT INTO sw_governance|INSERT INTO "|UPDATE ")/.test(statement)) expect(transaction).toBeDefined();
        return sql.prepare(statement).all(Object.fromEntries(bind.map((value, index) => ['$' + (index + 1), value])));
      },
      async transaction<T>(run: (transaction: object) => Promise<T>) {
        sql.exec('BEGIN IMMEDIATE');
        try {
          const result = await run({});
          sql.exec('COMMIT');
          return result;
        } catch (error) {
          sql.exec('ROLLBACK');
          throw error;
        }
      },
    },
  };
  const define = vi.fn<HostApp['resourceManager']['define']>();
  const use = vi.fn<HostApp['resourceManager']['use']>();
  const allow = vi.fn();
  const app = { resourceManager: { define, use }, acl: { allow } };
  const plugin = Object.assign(new WorkbenchShellPlugin(), { app, db: db as unknown as HostDatabase });
  await plugin.load();
  await plugin.install();
  await plugin.upgrade();
  serverWorkbenchRegistry(app).register({ id: 'hub', shortName: 'Hub', group: 'strategy', basePath: '/hub', menus: [] });
  const handlers = define.mock.calls[0]![0].actions;
  const guard = use.mock.calls.find(([, order]) => order.before === 'setCurrentRole')![0];
  function context(actionName: string, values: object, id: string, currentRole: string, method: string) {
    return {
      state: { currentUser: { id }, currentRole }, request: { method, body: values }, query: values as Record<string, unknown>,
      action: { resourceName: 'workbenchShell', actionName, params: { values } }, set: vi.fn(), body: undefined as unknown,
      throw(status: number): never { throw new Error(String(status)); },
    };
  }
  async function call<T = unknown>(name: string, input: object = {}, user = '2', role = 'admin',
    method = [setRoles, save, toggle, 'mcpCreateKey', 'adminUpsertRoleException', 'adminRevokeRoleException'].includes(name) ? 'POST' : 'GET') {
    const ctx = context(name, input, user, role, method);
    await handlers[name]!(ctx, next);
    expect(ctx.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
    return (ctx.body as { data: T }).data;
  }
  async function rpc(token: string, name?: string) {
    const request = { jsonrpc: '2.0', id: 1, method: name ? 'tools/call' : 'tools/list', params: name ? { name } : {} };
    const ctx = { ...context('mcp', request, '', '', 'POST'), state: undefined, headers: { authorization: 'Bearer ' + token } };
    await handlers.mcp!(ctx, next);
    return ctx;
  }
  const logs = () => sql.prepare('SELECT * FROM sw_governance_audit_logs ORDER BY id').all();
  return { sql, app, db, allow, handlers, guard, context, call, rpc, grants, grantPages, logs, definitions, createdRoles };
}

describe('admin center', () => {
  it('checks administrator access and requires an empty GET before reading the platform', async () => {
    const find = vi.fn(async () => []);
    const { call } = await fixture(true, find);
    const action = 'adminPlatformOverview';
    await expect(call(action, {}, '')).rejects.toThrow('401');
    await expect(call(action, {}, '2', 'member')).rejects.toThrow('403');
    await expect(call(action, {}, '2', 'admin', 'POST')).rejects.toThrow('405');
    await expect(call(action, { more: true })).rejects.toThrow('400');
    expect(find).not.toHaveBeenCalled();
  });

  it('projects only installed plugin identifiers and flags and counts registered business tables', async () => {
    const find = vi.fn(async () => [
      { name: 'auth', packageName: '@nocobase/plugin-auth', enabled: true, internalMeta: 'omitted-value' },
      { name: 'workflow', enabled: 0, installed: true, extraConfig: { note: 'omitted' } },
      { name: 'acl', enabled: 1, installed: false },
      { name: 'hub', enabled: true },
      { name: '@soundworkbench/plugin-auth-oidc', enabled: true },
      { name: 'invalid name', enabled: true },
    ]);
    const { db, call } = await fixture(true, find);
    Object.assign(db, { collections: new Map(['users', 'roles', 'hub_items', 'sw_feedback_items'].map(name => [name, {}])) });
    const result = await call<AdminPlatformOverview>('adminPlatformOverview', {}, '1', 'root');
    expect(find).toHaveBeenCalledWith({ attributes: ['name', 'packageName', 'enabled', 'installed'], raw: true });
    expect(result.nativeAdminPath).toBe('/admin');
    expect(result.plugins).toEqual([
      { name: '@nocobase/plugin-auth', kind: 'native', enabled: true },
      { name: '@soundworkbench/plugin-auth-oidc', kind: 'workbench', enabled: true },
      { name: 'hub', kind: 'workbench', enabled: true },
      { name: 'workflow', kind: 'native', enabled: false },
    ]);
    expect(JSON.stringify(result)).not.toContain('omitted');
    expect(result.metrics).toEqual({ nativeActive: 1, nativeUnused: 1, workbenches: 1 });
    expect(result.tables).toEqual({ native: 2, business: 2, total: 4 });
    expect(result.capabilities).toHaveLength(9);
    expect(result.capabilities.every(c => c.title && c.titleEn && c.module && c.description && c.descriptionEn)).toBe(true);
    expect(result.capabilities.map(c => c.status)).toEqual([
      'active', 'custom_supplement', 'custom_supplement', 'custom_supplement', 'installed_unused',
      'custom_supplement', 'custom_supplement', 'custom_supplement', 'custom_supplement',
    ]);
  });

  it('falls back to loaded modules and distinguishes missing host metadata from zero counts', async () => {
    const { app, call } = await fixture();
    expect(await call('adminPlatformOverview')).toMatchObject({
      plugins: [], metrics: { nativeActive: null, nativeUnused: null, workbenches: 1 }, tables: null,
    });
    Object.assign(app, { pm: { getPlugins: () => new Map([
      ['files', { options: { packageName: '@nocobase/plugin-file-manager', internalMeta: 'omitted' } }],
    ]) } });
    const result = await call<AdminPlatformOverview>('adminPlatformOverview');
    expect(result.plugins).toEqual([{ name: '@nocobase/plugin-file-manager', kind: 'native', enabled: true }]);
    expect(result.capabilities.find(c => c.module === 'file-manager')?.status).toBe('active');
    expect(result.metrics.nativeUnused).toBe(0);
  });

  it('gates every action by live grants and active session, audits denials and blocks direct resources', async () => {
    const { sql, allow, guard, call, context, logs, handlers } = await fixture();
    expect(allow).toHaveBeenCalledWith('workbenchShell', actions, 'loggedIn');
    for (const name of actions) await expect(call(name, {}, '3', 'admin')).rejects.toThrow('403');
    expect(logs().map(row => row.action)).toEqual(actions);
    expect(logs().every(row => row.status === 'denied' && row.actor_user_id === 3)).toBe(true);
    await expect(call('adminListMembers', {}, '2', 'member')).rejects.toThrow('403');
    const scoped = context('adminListRoles', {}, '2', 'admin', 'GET');
    await expect(handlers.adminListRoles!({ ...scoped, state: { ...scoped.state, isApiKey: true } }, next)).rejects.toThrow('403');
    await expect(call(save, email, '2', 'admin', 'GET')).rejects.toThrow('405');
    sql.exec("DELETE FROM rolesUsers WHERE userId=2 AND roleName='admin'");
    await expect(call('adminListRoles')).rejects.toThrow('403');
    for (const resourceName of [GOVERNANCE, 'users.' + GOVERNANCE, 'sw_role_exception_grants', 'users.sw_role_exception_grants']) {
      const ctx = context('create', {}, '1', 'root', 'POST');
      ctx.action.resourceName = resourceName;
      await expect(guard(ctx, next)).rejects.toThrow('403');
    }
    expect(() => sql.exec('DELETE FROM sw_governance_audit_logs')).toThrow('append-only');
    expect(() => sql.exec("UPDATE sw_governance_audit_logs SET status='ok'")).toThrow('append-only');
  });

  it('groups all roles and filters members without projecting private user fields', async () => {
    const { call } = await fixture();
    const roles = await call('adminListRoles');
    expect(roles).toMatchObject({ groups: {
      platform: [{ name: 'admin', securityLevel: 'privileged' },
        { name: 'design_system_viewer', title: '设计系统只读', securityLevel: 'standard' },
        { name: 'root', securityLevel: 'privileged' }],
      system: [{ name: 'member' }], qms: [{ name: 'qms_admin', securityLevel: 'standard' }],
      crm: [{ name: 'crm_global_viewer', securityLevel: 'standard' }, { name: 'crm_sales', securityLevel: 'standard' }],
    } });
    const members = await call('adminListMembers', { role: 'rd_viewer', keyword: 'THR', domain: 'planning', limit: '1' });
    expect(members).toMatchObject({ total: 1, items: [
      { id: '3', roles: ['planning_reader', 'rd_viewer'], domains: ['hub', 'planning', 'rd'] },
    ] });
    await call(setRoles, { userId: 3, grant: ['crm_sales'] });
    expect(await call('adminListMembers', { domain: 'crm' })).toMatchObject({ total: 1, items: [
      { id: '3', roles: ['crm_sales', 'planning_reader', 'rd_viewer'], domains: ['crm', 'hub', 'planning', 'rd'] },
    ] });
    expect(JSON.stringify([roles, members])).not.toMatch(/hidden|password|token|secret/i);
    expect(await call('adminListMembers', { limit: 1, offset: 3 })).toMatchObject({ total: 4, items: [{ active: false }] });
    await expect(call('adminListMembers', { limit: -1 })).rejects.toThrow('400');
  });

  it('counts users once and loads only grants for the requested stable page', async () => {
    const { call, sql, db, grantPages } = await fixture();
    sql.exec("INSERT INTO users VALUES (10,'last',NULL,'active'); INSERT INTO rolesUsers VALUES (10,'member',1)");
    const query = vi.spyOn(db.sequelize, 'query');
    const listPage = (offset: number) => call<{ total: number; items: { id: string }[] }>('adminListMembers', { limit: 3, offset });
    const first = await listPage(0);
    const last = await listPage(3);
    expect(first.total).toBe(5);
    expect(last.total).toBe(5);
    expect([...first.items, ...last.items].map(item => item.id)).toEqual(['1', '2', '3', '4', '10']);
    expect(first.items[1]).toMatchObject({ roles: ['admin', 'member'] });
    expect(last.items[1]).toMatchObject({ nickname: '', roles: ['member'] });
    expect(await listPage(5)).toEqual({ total: 5, items: [] });
    expect(grantPages).toEqual([[1, 2, 3], [4, 10]]);
    const statements = query.mock.calls.map(([sql]) => sql);
    expect(statements.some(sql => sql.includes('COUNT(*) AS total'))).toBe(true);
    expect(statements.some(sql => sql.includes('ORDER BY u."id" ASC LIMIT 3 OFFSET 3'))).toBe(true);
  });

  it('matches literal keywords in ids, usernames and nicknames and can select only roleless accounts', async () => {
    const { call, sql, grantPages } = await fixture();
    const members = (input: object) => call('adminListMembers', input);
    sql.exec("UPDATE users SET nickname='Tag!%_A' WHERE id=2");
    for (const keyword of ['  SeCoNd ', 'tag!%_', '2']) {
      expect(await members({ keyword })).toMatchObject({ total: 1, items: [{ id: '2' }] });
    }
    expect(await members({ keyword: 'tag!%_b' })).toEqual({ total: 0, items: [] });
    expect(await members({ keyword: '%_' })).toMatchObject({ total: 1, items: [{ id: '2' }] });
    expect(await members({ withoutRoles: 'true' })).toEqual({ total: 1, items: [
      { id: '4', username: 'fourth', nickname: 'Four', active: false, roles: [], domains: [] },
    ] });
    expect(await members({ withoutRoles: true, domain: 'hub' })).toEqual({ total: 0, items: [] });
    expect(grantPages).toEqual([[2], [2], [2], [2], [4]]);
    expect(await members({ withoutRoles: 'false' })).toMatchObject({ total: 4 });
  });

  it('filters by registered and inferred domains independently of the exact role', async () => {
    const { app, call, sql } = await fixture();
    serverWorkbenchRegistry(app).register({
      id: 'crm', shortName: 'CRM', group: 'strategy', basePath: '/crm', menus: [], requiredRoles: ['member'],
    });
    sql.exec("INSERT INTO rolesUsers VALUES (1,'doc_control',0),(2,'plm_admin',0),(3,'crm_reader',0),(3,'ontology_reader',0)");
    const members = async (domain: string, role?: string) => {
      const page = await call<{ total: number; items: { id: string }[] }>('adminListMembers', { domain, role });
      expect(page.total).toBe(page.items.length);
      return page.items.map(item => item.id);
    };
    expect(await members('crm')).toEqual(['2', '3']);
    expect(await members('crm', 'admin')).toEqual(['2']);
    expect(await members('rd')).toEqual(['1', '2', '3']);
    expect(await members('platform')).toEqual(['1', '2', '3']);
    expect(await members('system')).toEqual(['2']);
    expect(await members('hub')).toEqual(['1', '2', '3']);
    expect(await members('planning', 'member')).toEqual([]);
  });

  it('uses host table and column mappings and excludes soft-deleted users and grants before counting', async () => {
    const { db, sql, call } = await fixture();
    sql.exec(`
      CREATE VIEW directory AS SELECT id, username AS login, nickname, status,
        CASE WHEN id=1 THEN 1 END AS deleted_at FROM users;
      CREATE VIEW assignments AS SELECT userId AS uid, roleName AS role,
        CASE WHEN userId=2 THEN 1 END AS deleted_at FROM rolesUsers;
    `);
    const collection = db.getCollection.bind(db);
    vi.spyOn(db, 'getCollection').mockImplementation(name => {
      const result = collection(name);
      if (name === 'users' || name === 'rolesUsers') {
        Object.assign(result.model, {
          getTableName: () => ({ schema: 'main', tableName: name === 'users' ? 'directory' : 'assignments' }),
          options: { paranoid: true }, rawAttributes: {
            status: {}, username: { field: 'login' }, deletedAt: { field: 'deleted_at' },
            userId: { field: 'uid' }, roleName: { field: 'role' },
          },
        });
      }
      return result;
    });
    expect(await call('adminListMembers', { domain: 'hub', keyword: 'ir' })).toMatchObject({
      total: 1, items: [{ id: '3', username: 'third' }],
    });
    expect(await call('adminListMembers', { domain: 'platform' })).toEqual({ total: 0, items: [] });
  });

  it('applies only grant deltas, preserves a default and checks optimistic conflicts', async () => {
    const { call, grants, logs } = await fixture();
    await call(setRoles, { userId: 3, grant: ['member'], revoke: ['planning_reader'] });
    expect(grants('3')).toMatchObject([{ roleName: 'member', default: 0 }, { roleName: 'rd_viewer', default: 1 }]);
    expect(logs()[0]).toMatchObject({
      actor_user_id: 2, action: setRoles, target_type: 'member', target_id: '3', status: 'ok',
      before_json: '["planning_reader","rd_viewer"]', after_json: '["member","rd_viewer"]',
    });
    await expect(call(setRoles, { userId: 3, roles: ['member'], expectedRoles: ['member'] })).rejects.toThrow('409');
    await call(setRoles, { userId: 3, roles: ['member'], expectedRoles: ['rd_viewer', 'member'] });
    expect(grants('3')).toMatchObject([{ roleName: 'member', default: 1 }]);
    await call(setRoles, { userId: 3, grant: ['root'] }, '1', 'root');
    await call(setRoles, { userId: 3, revoke: ['root'] }, '1', 'root');
    expect(grants('3')).toHaveLength(1);
  });

  it('rejects self-demotion, non-root root changes, missing targets and empty or unknown roles', async () => {
    const { call, logs } = await fixture();
    await expect(call(setRoles, { userId: 2, roles: ['member'] })).rejects.toThrow('403');
    await expect(call(setRoles, { userId: 1, roles: ['admin'] }, '1', 'root')).rejects.toThrow('403');
    await expect(call(setRoles, { userId: 1, roles: ['member'] })).rejects.toThrow('403');
    await expect(call(setRoles, { userId: 3, grant: ['root'] })).rejects.toThrow('403');
    await expect(call(setRoles, { userId: 3, roles: [] })).rejects.toThrow('400');
    await expect(call(setRoles, { userId: 3, roles: ['missing'] })).rejects.toThrow('400');
    await expect(call(setRoles, { userId: 9, roles: ['member'] })).rejects.toThrow('404');
    expect(logs().every(row => row.status === 'denied')).toBe(true);
  });

  it('uses the OIDC table only and reports a missing table without creating one', async () => {
    const { definitions, call } = await fixture(false);
    expect(allowlistTable()).toBe(shellOrganization.oidc.allowlistTable);
    expect(allowlistTable({}, 'alternate')).toBe('alternate');
    expect(allowlistTable({ oidc: { allowlistTable: 'other_entries' } })).toBe('other_entries');
    expect(() => allowlistTable(shellOrganization, 'alternate')).toThrow('Conflicting');
    expect(() => allowlistTable({}, 'bad.name')).toThrow();
    expect(definitions.has(allowlistTable())).toBe(false);
    expect(await call(list)).toEqual({ available: false, items: [], total: 0 });
    await expect(call(save, email)).rejects.toThrow('503');
  });

  it('normalizes, deduplicates, edits, disables and reactivates with a version check', async () => {
    const { call, logs } = await fixture();
    expect(await call(save, email)).toMatchObject({ id: '1', identifierValue: 'sample@example.org', lockVersion: 1 });
    await expect(call(save, { ...email, identifierValue: 'sample@example.org' })).rejects.toThrow('409');
    await call(save, { ...email, id: 1, defaultRole: 'rd_viewer', lockVersion: 1 });
    await expect(call(toggle, { id: 1, status: 'disabled', lockVersion: 1 })).rejects.toThrow('409');
    await call(toggle, { id: 1, status: 'disabled', lockVersion: 2 });
    expect(await call(list, { identifierType: 'email', keyword: 'sample', status: 'disabled' }))
      .toMatchObject({ total: 1, items: [{ status: 'disabled', defaultRole: 'rd_viewer', lockVersion: 3 }] });
    expect(await call(toggle, { id: 1, status: 'active', lockVersion: 3 })).toMatchObject({ status: 'active', lockVersion: 4 });
    expect(logs().filter(row => row.status === 'ok')).toHaveLength(4);
    expect(logs().at(-1)).toMatchObject({ before_json: expect.stringContaining('disabled'), after_json: expect.stringContaining('active') });
    for (const [identifierType, raw, value] of [
      ['employee_no', ' e02 ', 'E02'], ['department', 'Unit  A', 'unit a'], ['feishu_open_id', ' caseSensitive ', 'caseSensitive'],
    ]) expect(await call(save, { identifierType, identifierValue: raw })).toMatchObject({ identifierValue: value });
    await expect(call(save, { identifierType: 'department', identifierValue: 'UNIT A' })).rejects.toThrow('409');
  });

  it('rejects unsafe roles, wildcards, invalid types and unrecognized fields', async () => {
    const { call } = await fixture();
    for (const patch of [{ defaultRole: 'admin' }, { defaultRole: 'root' }, { defaultRole: 'qms_admin' },
      { identifierType: 'unknown' }, { identifierValue: '*@example.org' }, { default_role: 'root' }]) {
      await expect(call(save, { ...email, ...patch })).rejects.toThrow('400');
    }
    expect(await call(list)).toMatchObject({ total: 0 });
  });

  it('rolls back both types of writes if their success audit fails', async () => {
    const { sql, call, grants, logs } = await fixture();
    sql.exec("CREATE TRIGGER fail_log BEFORE INSERT ON sw_governance_audit_logs WHEN NEW.status='ok' BEGIN SELECT RAISE(ABORT,'fail'); END");
    const before = grants('3');
    await expect(call(setRoles, { userId: 3, roles: ['member'] })).rejects.toThrow('500');
    await expect(call(save, email)).rejects.toThrow('500');
    expect(grants('3')).toEqual(before);
    expect(await call(list)).toMatchObject({ total: 0 });
    expect(logs().map(row => row.status)).toEqual(['error', 'error']);
  });

  it('keeps the posture global while filtering and paging the combined audit timeline', async () => {
    const { sql, call, rpc } = await fixture();
    await call(save, email);
    await expect(call('adminListRoles', {}, '3', 'rd_viewer')).rejects.toThrow('403');
    const { token } = await call<{ token: string }>('mcpCreateKey', { name: 'Local', ttlDays: 30 }, '3', 'rd_viewer');
    expect(await rpc(token, 'shell_list_members')).toMatchObject({ status: 403 });
    sql.exec("INSERT INTO sw_governance_audit_logs VALUES(50,2,'test','shell','','null','null','error','2000-01-01')");
    const metrics = { activeMembers: 3, activeAllowlist: 1, activeMcpKeys: 1, incidents24h: 2, registeredDomains: 1, mcpTools: 14 };
    expect(await call('adminAuditOverview', { limit: 1, offset: 1 })).toMatchObject({ total: 5, metrics, items: [expect.anything()] });
    expect(await call('adminAuditOverview', { category: 'mcp', status: 'denied' })).toMatchObject({
      total: 1, metrics, items: [{ category: 'mcp', action: 'shell_list_members' }],
    });
  });

  it('exposes exactly six admin reads, denying ordinary members and revoked administrators on the gateway', async () => {
    const { app, call, rpc, sql } = await fixture();
    const issue = (id: string, role: string) => call<{ token: string }>('mcpCreateKey', { name: 'Local', ttlDays: 30 }, id, role);
    const { token } = await issue('2', 'admin');
    const ordinary = await issue('3', 'rd_viewer');
    const names = ['shell_admin_posture', 'shell_list_members', 'shell_list_allowlist', 'shell_platform_overview', 'shell_drift_audit'];
    const personal = ['shell_delegations_list', 'shell_notifications_list'];
    const catalog = await call<{ tools: { name: string; tier: string }[] }>('mcpCatalog');
    const guard = 'shell_security_guard_summary';
    const blueprint = 'shell_blueprints_summary';
    const feedback = ['shell_feedback_list', 'shell_feedback_get', 'shell_feedback_create'];
    expect(catalog.tools.map(tool => tool.name)).toEqual([...names, ...personal, guard, blueprint, ...feedback, 'shell_feedback_triage']);
    expect(catalog.tools.map(tool => tool.tier)).toEqual([...Array(11).fill('read'), 'controlled_write', 'controlled_write']);
    expect(serverMcpRegistry(app).countTools()).toBe(14);
    const memberTools = [...personal, blueprint, ...feedback].map(name => ({ name }));
    expect(await rpc(ordinary.token)).toMatchObject({ body: { result: { tools: memberTools } } });
    for (const name of [...names, guard]) {
      expect(await rpc(ordinary.token, name)).toMatchObject({ status: 403 });
      expect(await rpc(token, name)).toMatchObject({ status: 200 });
    }
    sql.exec("DELETE FROM rolesUsers WHERE userId=2 AND roleName='admin'");
    expect(await rpc(token)).toMatchObject({ body: { result: { tools: memberTools } } });
    expect(await rpc(token, names[0])).toMatchObject({ status: 403 });
    expect(await rpc(token, guard)).toMatchObject({ status: 403 });
  });
});

describe('role drift', () => {
  const read = 'adminDriftAudit';
  const approve = 'adminUpsertRoleException';
  const remove = 'adminRevokeRoleException';
  const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const request = (days: number) => ({
    userId: 3, roleName: 'planning_reader', reason: 'sampleNote', expiresAt: future(days),
  });
  const directory = `CREATE TABLE rd_org_directory_members(linked_user_id TEXT,department_name TEXT,active INTEGER);
    INSERT INTO rd_org_directory_members VALUES ('3','Engineering',1)`;

  it('detects all six findings, counts users once and projects only masked details', async () => {
    const { call, sql } = await fixture();
    sql.exec(directory);
    sql.exec(`UPDATE users SET username='svc_demo' WHERE id=1;
      UPDATE users SET username='',nickname='' WHERE id=4;
      INSERT INTO rd_org_directory_members VALUES ('4','Quality',0);
      INSERT INTO "${allowlistTable()}" (identifier_type,identifier_value,status,default_role,lock_version)
        VALUES ('department','quality','active','rd_viewer',1)`);
    const denial = sql.prepare(`INSERT INTO sw_mcp_audit_logs
      (key_id,user_id,domain_id,tool_name,action_kind,target_entity,target_id,status,denied_reason,duration_ms,created_at)
      VALUES ('',3,'shell','sample','read','','','denied','internalMeta',0,?)`);
    for (let i = 0; i < 4; i++) denial.run(future(0));
    denial.run(future(-2));
    expect((await call<AdminDriftAudit>(read)).items.map(row => row.type)).not.toContain('mcp_denied_spike');
    denial.run(future(0));
    await call(approve, { ...request(2), userId: 2, roleName: 'admin' }, '1', 'root');
    const result = await call<AdminDriftAudit>(read);
    expect(result.items.map(row => row.type).sort()).toEqual([
      'cross_dept_drift', 'departed_with_access', 'exception_expiring', 'ghost_or_unnamed', 'mcp_denied_spike', 'service_overprivileged',
    ]);
    expect(result.metrics).toEqual({ totalUsers: 4, compliantUsers: 1, complianceRate: 25,
      highCount: 2, mediumCount: 3, lowCount: 1, expiringExceptions: 1 });
    expect(result.items).toContainEqual(expect.objectContaining({ type: 'departed_with_access', permissions: ['OIDC'] }));
    expect(JSON.stringify(result)).not.toMatch(/sampleNote|internalMeta|svc_demo|third|engineering|quality|hidden/i);
  });

  it('checks access even without optional tables and reports inactive accounts with only MCP access', async () => {
    const { call, sql } = await fixture(false);
    await expect(call(read, {}, '2', 'member')).rejects.toThrow('403');
    await expect(call(read, { more: true })).rejects.toThrow('400');
    await expect(call(read, {}, '2', 'admin', 'POST')).rejects.toThrow('405');
    expect(await call(read)).toMatchObject({ items: [], exceptions: [], metrics: { complianceRate: 100 } });
    await call('mcpCreateKey', { name: 'Local', ttlDays: 30 }, '3', 'rd_viewer');
    sql.exec("UPDATE users SET status='inactive' WHERE id=3; DELETE FROM rolesUsers WHERE userId=3");
    expect(await call(read)).toMatchObject({ items: [{ type: 'departed_with_access', permissions: ['MCP'] }] });
    sql.exec("UPDATE sw_mcp_api_keys SET revoked_at='2020-01-01'; INSERT INTO rolesUsers VALUES(9,'member',1)");
    expect(await call(read)).toMatchObject({ items: [{ type: 'ghost_or_unnamed' }] });
  });

  it('exempts only the approved role until expiry or revocation and rejects stale changes', async () => {
    const { sql, call, logs } = await fixture();
    sql.exec(directory);
    const drift = { items: [{ type: 'cross_dept_drift', permissions: ['planning_reader'] }] };
    expect(await call(read)).toMatchObject(drift);
    const first = await call<{ id: string; updatedAt: string }>(approve, request(30));
    expect(await call(read)).toMatchObject({ items: [], exceptions: [{ id: first.id, expiring: false }] });
    expect(sql.prepare('SELECT approved_by,reason FROM sw_role_exception_grants').get())
      .toMatchObject({ approved_by: 2, reason: 'sampleNote' });
    const second = await call<{ updatedAt: string }>(approve, { ...request(3), expectedUpdatedAt: first.updatedAt });
    expect(await call(read)).toMatchObject({ items: [{ type: 'exception_expiring' }], metrics: { complianceRate: 100 } });
    await expect(call(remove, { id: first.id, expectedUpdatedAt: first.updatedAt })).rejects.toThrow('409');
    await expect(call(approve, request(4))).rejects.toThrow('409');
    await call(remove, { id: first.id, expectedUpdatedAt: second.updatedAt });
    expect(await call(read)).toMatchObject({ ...drift, exceptions: [] });
    expect(logs().filter(row => row.status === 'ok').map(row => row.action)).toEqual([approve, approve, remove]);
    expect(logs().at(-1)).toMatchObject({ target_type: 'role_exception', after_json: expect.stringContaining('revoked') });
    await call(approve, request(30));
    sql.exec("UPDATE sw_role_exception_grants SET expires_at='2020-01-01'");
    expect(await call(read)).toMatchObject({ ...drift, exceptions: [] });
  });

  it('rejects self approval, unassigned roles, invalid dates and rolls back on audit failure', async () => {
    const { sql, call } = await fixture();
    await expect(call(approve, { ...request(30), userId: 2, roleName: 'admin' })).rejects.toThrow('403');
    await expect(call(approve, { ...request(30), roleName: 'admin' })).rejects.toThrow('400');
    await expect(call(approve, request(-1))).rejects.toThrow('400');
    await expect(call(approve, { ...request(30), approvedBy: 1 })).rejects.toThrow('400');
    sql.exec("CREATE TRIGGER fail_log BEFORE INSERT ON sw_governance_audit_logs WHEN NEW.status='ok' BEGIN SELECT RAISE(ABORT,'fail'); END");
    await expect(call(approve, request(30))).rejects.toThrow('500');
    expect(sql.prepare('SELECT id FROM sw_role_exception_grants').all()).toEqual([]);
  });

  it('provisions a non-default design viewer once and exempts only that grant from department drift', async () => {
    const { call, sql, createdRoles } = await fixture();
    const role = 'design_system_viewer';
    expect([...createdRoles.values()]).toEqual([{
      name: role, title: '设计系统只读', default: false, allowConfigure: false, allowNewMenu: false,
      allowNewMobileMenu: false, snippets: [], strategy: { actions: [] },
    }]);
    sql.exec(`
      INSERT INTO users VALUES (5,'design','Design','active'),(6,'other','Other','active');
      CREATE TABLE rd_org_directory_members(linked_user_id TEXT,department_name TEXT,active INTEGER);
      INSERT INTO rd_org_directory_members VALUES ('5','Engineering',1),('6','Sales',1);
    `);
    await call(setRoles, { userId: 5, roles: [role] });
    await call(setRoles, { userId: 6, roles: [role, 'qms_admin'] });
    expect(await call('adminListMembers', { domain: 'platform', role })).toMatchObject({
      total: 2, items: [{ id: '5', domains: ['platform'] }, { id: '6', domains: ['hub', 'platform', 'qms'] }],
    });
    expect(await call('adminListMembers', { domain: 'hub', role })).toMatchObject({ total: 1, items: [{ id: '6' }] });
    await expect(call('adminListRoles', {}, '5', role)).rejects.toThrow('403');
    const audit = await call<AdminDriftAudit>(read);
    expect(audit.items.filter(item => item.type === 'cross_dept_drift')).toMatchObject([
      { department: 'crm', permissions: ['qms_admin'] },
    ]);
  });

  it('classifies crm_global_viewer as CRM read-only without admin privilege or write drift false positives', async () => {
    const { app, call, sql } = await fixture();
    serverWorkbenchRegistry(app).register({
      id: 'crm', shortName: 'CRM', group: 'core-process', basePath: '/crm',
      requiredRoles: ['crm_sales', 'crm_viewer', 'crm_global_viewer'],
      menus: [
        { key: 'crm-home', label: 'Sales', path: '/crm' },
        { key: 'crm-admin', label: 'CRM Admin', path: '/crm/admin', requiredRoles: ['crm_admin'] },
      ],
    });
    const visible = visibleDomains(serverWorkbenchRegistry(app).getSnapshot(), ['crm_global_viewer']);
    expect(visible.map(domain => domain.id)).toEqual(['hub', 'crm']);
    expect(visible.find(domain => domain.id === 'crm')?.menus.map(menu => menu.key)).toEqual(['crm-home']);

    sql.exec(`
      INSERT INTO users VALUES (5,'exec_crm','Exec','active'),(6,'sales_ro','SalesRO','active'),
        (7,'svc_crm_ro','ServiceRO','active'),(8,'rd_cross','RdCross','active');
      INSERT INTO rolesUsers VALUES (5,'crm_global_viewer',1),(6,'crm_global_viewer',1),
        (7,'crm_global_viewer',1),(8,'crm_global_viewer',1);
      CREATE TABLE rd_org_directory_members(linked_user_id TEXT,department_name TEXT,active INTEGER);
      INSERT INTO rd_org_directory_members VALUES ('5','管理层',1),('6','销售部',1),('8','Engineering',1);
    `);

    await expect(call('adminListRoles', {}, '5', 'crm_global_viewer')).rejects.toThrow('403');
    expect(await call('adminListMembers', { domain: 'crm', role: 'crm_global_viewer' })).toMatchObject({
      total: 4,
      items: [
        { id: '5', roles: ['crm_global_viewer'], domains: ['crm', 'hub'] },
        { id: '6', roles: ['crm_global_viewer'], domains: ['crm', 'hub'] },
        { id: '7', roles: ['crm_global_viewer'], domains: ['crm', 'hub'] },
        { id: '8', roles: ['crm_global_viewer'], domains: ['crm', 'hub'] },
      ],
    });

    const audit = await call<AdminDriftAudit>(read);
    expect(audit.items.some(item => item.type === 'service_overprivileged')).toBe(false);
    const crmGlobalFindings = audit.items.filter(item => item.permissions.includes('crm_global_viewer'));
    expect(crmGlobalFindings).toHaveLength(1);
    expect(crmGlobalFindings[0]).toMatchObject({
      type: 'cross_dept_drift', department: 'rd', risk: 'medium', permissions: ['crm_global_viewer'],
    });
  });
});
