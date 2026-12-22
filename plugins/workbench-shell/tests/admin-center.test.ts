import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { serverMcpRegistry, serverWorkbenchRegistry, WorkbenchShellPlugin, type HostApp, type HostDatabase } from '../src/server';
import { allowlistTable } from '../src/server/admin-allowlist';
import type { AdminPlatformOverview } from '../src/shared/admin-platform';
import { GOVERNANCE } from '../src/server/admin-center';
import { shellOrganization } from '../src/shared/catalog';

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const sql of databases.splice(0)) sql.close();
});

const next = async () => undefined;
const actions = ['adminListRoles', 'adminListMembers', 'adminSetMemberRoles', 'adminListAllowlist',
  'adminUpsertAllowlist', 'adminToggleAllowlist', 'adminAuditOverview', 'adminPlatformOverview'];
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
      if (name === 'roles') return { model: { findAll: async () =>
        ['admin', 'root', 'member', 'rd_viewer', 'planning_reader', 'qms_admin', 'insights_reader', 'hub_editor', 'crm_sales']
          .map(name => ({ name, title: name, config: 'hidden' })) } };
      if (name === 'rolesUsers') return { model: {
        findAll: async ({ where }: { where?: Grant }) => where ? grants(where.userId) : sql.prepare('SELECT * FROM rolesUsers').all(),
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
    method = [setRoles, save, toggle, 'mcpCreateKey'].includes(name) ? 'POST' : 'GET') {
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
  return { sql, app, db, allow, handlers, guard, context, call, rpc, grants, logs, definitions };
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
    for (const resourceName of [GOVERNANCE, 'users.' + GOVERNANCE]) {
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
      platform: [{ name: 'admin', securityLevel: 'privileged' }, { name: 'root', securityLevel: 'privileged' }],
      system: [{ name: 'member' }], qms: [{ name: 'qms_admin', securityLevel: 'standard' }],
      crm: [{ name: 'crm_sales', securityLevel: 'standard' }],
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
    const metrics = { activeMembers: 3, activeAllowlist: 1, activeMcpKeys: 1, incidents24h: 2, registeredDomains: 1, mcpTools: 13 };
    expect(await call('adminAuditOverview', { limit: 1, offset: 1 })).toMatchObject({ total: 5, metrics, items: [expect.anything()] });
    expect(await call('adminAuditOverview', { category: 'mcp', status: 'denied' })).toMatchObject({
      total: 1, metrics, items: [{ category: 'mcp', action: 'shell_list_members' }],
    });
  });

  it('exposes exactly five admin reads, denying ordinary members and revoked administrators on the gateway', async () => {
    const { app, call, rpc, sql } = await fixture();
    const issue = (id: string, role: string) => call<{ token: string }>('mcpCreateKey', { name: 'Local', ttlDays: 30 }, id, role);
    const { token } = await issue('2', 'admin');
    const ordinary = await issue('3', 'rd_viewer');
    const names = ['shell_admin_posture', 'shell_list_members', 'shell_list_allowlist', 'shell_platform_overview'];
    const personal = ['shell_delegations_list', 'shell_notifications_list'];
    const catalog = await call<{ tools: { name: string; tier: string }[] }>('mcpCatalog');
    const guard = 'shell_security_guard_summary';
    const blueprint = 'shell_blueprints_summary';
    const feedback = ['shell_feedback_list', 'shell_feedback_get', 'shell_feedback_create'];
    expect(catalog.tools.map(tool => tool.name)).toEqual([...names, ...personal, guard, blueprint, ...feedback, 'shell_feedback_triage']);
    expect(catalog.tools.map(tool => tool.tier)).toEqual([...Array(10).fill('read'), 'controlled_write', 'controlled_write']);
    expect(serverMcpRegistry(app).countTools()).toBe(13);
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
