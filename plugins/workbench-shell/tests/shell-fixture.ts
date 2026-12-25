import { EventEmitter } from 'node:events';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, expect, vi } from 'vitest';
import { WorkbenchShellPlugin, serverMcpRegistry, type HostApp, type HostDatabase, type McpToolProvider } from '../src/server';
import { createMcpGateway } from '../src/server/mcp-gateway';
import type { McpDatabase } from '../src/server/mcp-keys';

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});
const next = async () => undefined;
type Field = { name: string; type: string; primaryKey?: boolean; allowNull: boolean; unique?: boolean };
export type Issued = { key: { keyId: string; userId: string }; token: string };

export async function shellFixture(provider?: McpToolProvider) {
  const sql = new DatabaseSync(':memory:');
  databases.push(sql);
  const roles = new Map([['1', ['member', 'editor']], ['2', ['member']], ['3', ['member', 'admin']]]);
  const users = new Set(roles.keys());
  const definitions = new Map<string, Field[]>();
  const indexes = new Map<string, { name: string; fields: string[]; unique?: boolean }[]>();
  const events = new EventEmitter();
  const db = {
    on: events.on.bind(events),
    collection({ name, fields, indexes: keys }: {
      name: string; fields: Field[]; indexes?: { name: string; fields: string[]; unique?: boolean }[];
    }) {
      if (keys) indexes.set(name, keys);
      definitions.set(name, fields);
      return { model: {} };
    },
    getCollection(name: string) {
      return { model: { async sync() {
        const columns = definitions.get(name)!.map(f => [
          f.name, f.type === 'integer' || f.type === 'bigInt' ? 'INTEGER' : 'TEXT',
          f.primaryKey ? 'PRIMARY KEY' : '', f.unique ? 'UNIQUE' : '', f.allowNull ? '' : 'NOT NULL',
        ].join(' '));
        sql.exec('CREATE TABLE IF NOT EXISTS ' + name + '(' + columns.join(',') + ')');
        for (const key of indexes.get(name) ?? []) {
          sql.exec('CREATE ' + (key.unique ? 'UNIQUE ' : '') + 'INDEX IF NOT EXISTS ' + key.name +
            ' ON ' + name + '(' + key.fields.join(',') + ')');
        }
      } } };
    },
    getRepository(name: string) {
      if (name === 'roles') return { findOne: async () => ({ name: 'design_system_viewer' }) };
      if (name === 'users') return { findOne: async ({ filterByTk: id }: { filterByTk: string }) =>
        users.has(id) ? { id, nickname: 'User ' + id } : null };
      if (name !== 'rolesUsers') throw new Error('Unknown repository');
      return { find: async ({ filter }: { filter: { userId?: string; roleName?: { $in: string[] } } }) =>
        [...roles].flatMap(([userId, names]) => filter.userId && userId !== filter.userId ? [] :
          names.filter(name => !filter.roleName || filter.roleName.$in.includes(name)).map(roleName => ({ userId, roleName }))) };
    },
    sequelize: {
      getDialect: () => 'sqlite',
      async query(statement: string, { bind = [] }: { bind?: SQLInputValue[] } = {}) {
        const values = Object.fromEntries(bind.map((value, index) => ['$' + (index + 1), value]));
        return sql.prepare(statement).all(values);
      },
      async transaction<T>(run: (tx: object) => Promise<T>) {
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
  const use = vi.fn<HostApp['resourceManager']['use']>();
  const define = vi.fn<HostApp['resourceManager']['define']>();
  const allow = vi.fn();
  const app = { acl: { allow }, resourceManager: { use, define } };
  const shell = Object.assign(new WorkbenchShellPlugin(), { app, db: db as unknown as HostDatabase });
  await shell.load();
  await shell.install();
  await shell.upgrade();
  const registry = serverMcpRegistry(app);
  if (provider) registry.register(provider);
  const actions = define.mock.calls[0]![0].actions;
  const guard = use.mock.calls.find(([, order]) => order.before === 'setCurrentRole')![0];
  const beforeAuth = use.mock.calls.find(([, order]) => order.before === 'auth')![0];
  function context(actionName: string, method: string, values?: unknown, userId = '1', currentRole = 'member') {
    return {
      request: { method, body: values }, state: { currentUser: { id: userId }, currentRole },
      action: { resourceName: 'workbenchShell', actionName, params: { values } },
      body: undefined as unknown, set: vi.fn(), throw(status: number): never { throw new Error(String(status)); },
    };
  }
  async function session<T = unknown>(name: string, input: Record<string, unknown> = {}, id = '1', role = 'member') {
    const post = ['mcpCreateKey', 'mcpRevokeKey', 'delegationsCreate', 'delegationsRevoke', 'notificationsRemind',
      'notificationsDispatchDue', 'feedbackCreate', 'feedbackTriage', 'platformConfigChange', 'platformConfigRollback'].includes(name);
    const ctx = { ...context(name, post ? 'POST' : 'GET', post ? input : undefined, id, role), query: post ? {} : input };
    await actions[name]!(ctx, next);
    expect(ctx.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
    return (ctx.body as { data: T }).data;
  }
  const issue = (ttlDays = 30) => session<Issued>('mcpCreateKey', { name: 'Local', ttlDays });
  async function rpc(token: string, body: unknown, method = 'POST') {
    const ctx = { ...context('mcp', method, body), state: undefined, headers: { authorization: 'Bearer ' + token } };
    await beforeAuth(ctx, async () => {
      expect(ctx.headers.authorization).toBeUndefined();
      return guard(ctx, () => actions.mcp!(ctx, next));
    });
    expect(ctx.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(ctx).toMatchObject({ withoutDataWrapping: true });
    return { status: (ctx as { status?: number }).status, body: ctx.body };
  }
  const logs = () => sql.prepare('SELECT * FROM sw_mcp_audit_logs ORDER BY id').all();
  const limited = () => createMcpGateway(db as unknown as McpDatabase, registry, { read: 1, controlled_write: 1 });
  return { app, db, sql, roles, users, logs, guard, actions, allow, context, issue, session, rpc, limited,
    definitions, indexes, events, sequelize: db.sequelize };
}
