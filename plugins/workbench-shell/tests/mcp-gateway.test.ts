import { createHash } from 'node:crypto';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  serverNotifications, resolveEffectiveApprover, createMcpRegistry, serverMcpRegistry, serverAttachments, WorkbenchShellPlugin, type AttachmentMetadata, type Handler, type HostApp, type HostDatabase,
  type McpToolActor, type McpToolDefinition, type McpToolProvider,
} from '../src/server';
import { serverBlueprintRegistry, serverSecurityGuard, serverMcpRegistry as sharedRegistry } from '../src/shared/server-registry';
import { createMcpGateway } from '../src/server/mcp-gateway';
import type { McpDatabase } from '../src/server/mcp-keys';
import { redactMcpResult } from '../src/server/mcp-privacy';

const actor: McpToolActor = {
  userId: '1', numericUserId: 1, displayName: 'One', roles: ['member'], keyId: '', keyName: '', keyPrefix: '',
};
const read: McpToolDefinition = {
  name: 'demo.read', description: 'Read', inputSchema: { type: 'object' }, tier: 'read', legacyAliases: ['old_read'],
  execute: async (args, ctx) => ({ args, id: ctx.actor.userId }),
};
const write: McpToolDefinition = {
  ...read, name: 'demo.save', tier: 'controlled_write', legacyAliases: [], canAccess: a => a.roles.includes('editor'),
};
const provider: McpToolProvider = {
  domainId: 'demo', namespacePrefixes: ['demo.'], canAccess: a => a.roles.includes('member'), tools: [read, write],
};
const databases: DatabaseSync[] = [];
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const db of databases.splice(0)) db.close();
});

describe('MCP registry', () => {
  it('isolates apps, stages registration atomically and protects canonical names and aliases', () => {
    const resourceManager = {};
    const registry = serverMcpRegistry({ resourceManager });
    expect(sharedRegistry({ resourceManager })).toBe(registry);
    expect(sharedRegistry({ resourceManager: {} })).not.toBe(registry);
    const remove = registry.register(provider);
    const extra = { ...read, name: 'demo.extra', legacyAliases: [] };
    for (const tool of [
      { ...extra, name: 'foreign' }, { ...extra, name: read.name },
      { ...extra, legacyAliases: ['old_read'] }, { ...extra, legacyAliases: [write.name] },
      { ...extra, name: 'old_read' }, { ...extra, legacyAliases: ['new', 'new'] },
    ]) {
      expect(() => registry.register({ ...provider, domainId: 'other', namespacePrefixes: ['demo.', 'old_'],
        tools: [{ ...extra, name: 'demo.staged' }, tool] })).toThrow();
      expect(registry.resolveTool('demo.staged', actor).status).toBe('not_found');
    }
    expect(registry.resolveTool('old_read', actor)).toMatchObject({ status: 'ok', tool: { name: read.name } });
    remove();
    expect(registry.resolveTool('old_read', actor).status).toBe('not_found');
    registry.register(provider);
    remove();
    expect(registry.listToolsForActor(actor).map(t => t.name)).toEqual([read.name]);
  });

  it('rechecks both policies and denies empty grants, absent or throwing provider policies', () => {
    const registry = createMcpRegistry();
    let open = true;
    registry.register({ ...provider, canAccess: () => open });
    expect(registry.listToolsForActor({ ...actor, roles: [] })).toEqual([]);
    expect(registry.resolveTool(write.name, actor).status).toBe('denied');
    expect(registry.resolveTool(write.name, { ...actor, roles: ['editor'] }).status).toBe('ok');
    open = false;
    expect(registry.resolveTool('old_read', actor).status).toBe('denied');
    for (const policy of [undefined, () => { throw new Error(); }]) {
      const closed = createMcpRegistry();
      closed.register({ ...provider, canAccess: policy });
      expect(closed.listToolsForActor(actor)).toEqual([]);
      expect(closed.resolveTool(read.name, actor).status).toBe('denied');
    }
  });
});

const next = async () => undefined;
const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
const call = (name: string, args: unknown = {}) => ({ ...ping, method: 'tools/call', params: { name, arguments: args } });
type Field = { name: string; type: string; primaryKey?: boolean; allowNull: boolean; unique?: boolean };
type Issued = { key: { keyId: string; userId: string }; token: string };

async function fixture(tools = provider.tools) {
  const sql = new DatabaseSync(':memory:');
  databases.push(sql);
  const roles = new Map([['1', ['member', 'editor']], ['2', ['member']], ['3', ['member', 'admin']]]);
  const users = new Set(roles.keys());
  const definitions = new Map<string, Field[]>();
  const db = {
    collection({ name, fields }: { name: string; fields: Field[] }) {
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
      } } };
    },
    getRepository(name: string) {
      if (name === 'users') return { findOne: async ({ filterByTk: id }: { filterByTk: string }) =>
        users.has(id) ? { id, nickname: 'User ' + id } : null };
      if (name !== 'rolesUsers') throw new Error('Unknown repository');
      return { find: async ({ filter }: { filter: { userId: string } }) =>
        (roles.get(filter.userId) ?? []).map(roleName => ({ roleName })) };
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
  registry.register({ ...provider, tools });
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
    const post = ['mcpCreateKey', 'mcpRevokeKey', 'delegationsCreate', 'delegationsRevoke', 'notificationsRemind'].includes(name);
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
  return { app, sql, roles, users, logs, guard, actions, allow, context, issue, session, rpc, limited };
}

describe('shell MCP resource', () => {
  it('shares only blueprint summaries over MCP and restricts full specs to member GET requests', async () => {
    const { app, issue, rpc, session, actions, context, logs, roles } = await fixture();
    const registry = serverBlueprintRegistry(app);
    const spec = { id: 'sample', title: 'Sample', nodes: [
      { id: 'draft', title: 'Draft detail', status: 'verified' as const },
    ] };
    registry.register(spec);
    registry.register({ id: 'other', title: 'Other', nodes: [] });
    for (const name of ['blueprintsList', 'blueprintGet']) {
      await expect(actions[name]!({ ...context(name, 'GET'), state: undefined }, next)).rejects.toThrow('401');
      await expect(actions[name]!(context(name, 'POST'), next)).rejects.toThrow('405');
      await expect(session(name, {}, '1', 'admin')).rejects.toThrow('403');
    }
    for (const id of [undefined, '', '../sample', ['sample'], 'sample\n', 'x'.repeat(49)]) {
      await expect(session('blueprintGet', { id })).rejects.toThrow('400');
    }
    await expect(session('blueprintGet', { id: 'absent' })).rejects.toThrow('404');
    await expect(session('blueprintGet', { id: spec.id })).resolves.toEqual(spec);
    const summaries = registry.listSummaries();
    expect(summaries[0]).toMatchObject({ verifiedCount: 0, needsEvidenceCount: 1 });
    await expect(session('blueprintsList')).resolves.toEqual(summaries);

    const { token } = await issue();
    const name = 'shell_blueprints_summary';
    for (const [input, expected] of [[{}, summaries], [{ workbenchId: spec.id }, summaries[0]]] as const) {
      expect(await rpc(token, call(name, input))).toMatchObject({
        status: 200, body: { result: { content: [{ type: 'text', text: JSON.stringify(expected) }] } },
      });
      expect(logs().at(-1)).toMatchObject({ tool_name: name, action_kind: 'read', status: 'ok' });
    }
    for (const args of [{ workbenchId: '../sample' }, { workbenchId: 1 }, { extra: true }]) {
      expect(await rpc(token, call(name, args))).toMatchObject({ body: { error: {} } });
    }
    roles.set('1', []);
    expect(await rpc(token, call(name))).toMatchObject({ status: 403 });
    await expect(session('blueprintsList')).rejects.toThrow('403');
  });

  it('locks down native REST and session actions and supports the protocol without host login', async () => {
    const { guard, context, actions, allow, issue, rpc } = await fixture();
    expect(allow).toHaveBeenCalledWith('workbenchShell',
      ['mcpListKeys', 'mcpCreateKey', 'mcpRevokeKey', 'mcpListAudit', 'mcpCatalog'], 'loggedIn');
    for (const table of ['sw_mcp_api_keys', 'sw_mcp_audit_logs']) {
      for (const method of ['GET', 'POST']) {
        const ctx = context('list', method);
        ctx.action.resourceName = 'users.' + table;
        await expect(guard(ctx, next)).rejects.toThrow('403');
      }
    }
    const scoped = { ...context('mcpCreateKey', 'POST', { name: 'Local', ttlDays: 30 }),
      state: { currentUser: { id: 1 }, isApiKey: true, authTokenRole: 'member' } };
    await expect(actions.mcpCreateKey!(scoped, next)).rejects.toThrow('403');
    const { token } = await issue();
    expect(await rpc(token, ping, 'GET')).toMatchObject({ status: 405 });
    expect(await rpc(token, { ...ping, method: 'initialize' })).toMatchObject({
      status: 200, body: { id: 1, jsonrpc: '2.0', result: { protocolVersion: '2025-03-26', capabilities: { tools: {} } } },
    });
    expect(await rpc(token, { jsonrpc: '2.0', method: 'notifications/initialized' })).toEqual({ status: 202, body: null });
    expect(await rpc(token, ping)).toMatchObject({ status: 200, body: { result: {} } });
    expect(await rpc(token, { ...ping, method: 'unknown' })).toMatchObject({ body: { error: { code: -32601 } } });
    expect(await rpc(token, { ...ping, jsonrpc: '1.0' })).toMatchObject({ body: { error: { code: -32600 } } });
    expect(await rpc(token, call(read.name, []))).toMatchObject({ body: { error: { code: -32602 } } });
    expect(await rpc(token, call('unknown'))).toMatchObject({ status: 404 });
  });

  it('lists canonical names, honors active session roles and rechecks live DB grants on every bearer request', async () => {
    const { roles, users, issue, session, rpc, logs } = await fixture();
    const { token, key } = await issue();
    const personal = [{ name: 'shell_delegations_list' }, { name: 'shell_notifications_list' }, { name: 'shell_blueprints_summary' }];
    expect(await session('mcpCatalog')).toMatchObject({ domains: ['shell', 'demo'],
      tools: [...personal.map(tool => ({ ...tool, tier: 'read' })), { name: read.name, tier: 'read' }] });
    const list = { ...ping, method: 'tools/list' };
    expect(await rpc(token, list)).toMatchObject({ body: { result: { tools: [...personal, { name: read.name }, { name: write.name }] } } });
    roles.set('1', ['member']);
    expect(await rpc(token, list)).toMatchObject({ body: { result: { tools: [...personal, { name: read.name }] } } });
    expect(await rpc(token, call(write.name))).toMatchObject({ status: 403 });
    expect(logs().at(-1)).toMatchObject({
      key_id: key.keyId, user_id: 1, domain_id: 'demo', tool_name: write.name, status: 'denied',
      action_kind: 'write', denied_reason: 'Access denied', duration_ms: expect.any(Number),
    });
    expect(await rpc(token, call('old_read', { n: 5 }))).toMatchObject({
      status: 200, body: { result: { content: [{ type: 'text', text: JSON.stringify({ args: { n: 5 }, id: '1' }) }] } },
    });
    expect(logs().at(-1)).toMatchObject({ tool_name: read.name, action_kind: 'read', status: 'ok' });
    roles.set('1', ['editor']);
    expect(await rpc(token, call('old_read'))).toMatchObject({ status: 403 });
    for (const grants of [[], ['anonymous', 'guest']]) {
      roles.set('1', grants);
      expect(await rpc(token, ping)).toMatchObject({ status: 403 });
    }
    roles.set('1', ['member']);
    users.delete('1');
    expect(await rpc(token, ping)).toMatchObject({ status: 401 });
  });

  it('uses SHA-256 compatible legacy keys only on a primary miss, never for a revoked or mismatched primary', async () => {
    const { sql, issue, rpc, session } = await fixture();
    const { token, key } = await issue();
    expect(token).toMatch(/^swb_mcp_[a-f0-9]{16}\.[\w-]{43}$/);
    const digest = 'sha256:' + createHash('sha256').update(token.split('.')[1]!).digest('hex');
    expect(sql.prepare('SELECT secret_hash FROM sw_mcp_api_keys').get()?.secret_hash).toBe(digest);
    expect(await rpc(token + 'x', ping)).toMatchObject({ status: 401 });
    expect(await rpc(token.slice(0, 30), ping)).toMatchObject({ status: 401 });
    sql.exec('CREATE TABLE rd_mcp_api_keys AS SELECT * FROM sw_mcp_api_keys');
    sql.exec("UPDATE sw_mcp_api_keys SET secret_hash='invalid'");
    expect(await rpc(token, ping)).toMatchObject({ status: 401 });
    sql.prepare("UPDATE sw_mcp_api_keys SET secret_hash=?,revoked_at='now'").run(digest);
    expect(await rpc(token, ping)).toMatchObject({ status: 401 });
    sql.exec('DELETE FROM sw_mcp_api_keys');
    expect(await rpc(token, ping)).toMatchObject({ status: 200 });
    expect(await session('mcpListKeys')).toMatchObject({ items: [{ keyId: key.keyId, callCount: 1 }] });
    await session('mcpRevokeKey', { keyId: key.keyId });
    expect(await rpc(token, ping)).toMatchObject({ status: 401 });
  });

  it('enforces TTL, owner isolation, team privileges, single disclosure, quota and immutable audit', async () => {
    const { sql, issue, rpc, session, logs } = await fixture();
    await expect(issue(31)).rejects.toThrow('400');
    await expect(session('mcpCreateKey', { name: 'Local', ttlDays: 30, userId: '2' })).rejects.toThrow('400');
    const { token, key } = await issue();
    const target = { keyId: key.keyId };
    for (const ttl of [90, 180, 365, 30, 30, 30, 30, 30, 30]) await issue(ttl);
    await expect(issue()).rejects.toThrow('409');
    expect(await session('mcpListKeys', {}, '2')).toMatchObject({ items: [], activeCount: 0 });
    await expect(session('mcpRevokeKey', target, '2')).rejects.toThrow('404');
    await expect(session('mcpListKeys', { scope: 'team' }, '3')).rejects.toThrow('403');
    await expect(session('mcpListAudit')).rejects.toThrow('403');
    const team = await session('mcpListKeys', { scope: 'team' }, '3', 'admin');
    expect(team).toMatchObject({ activeCount: 10, total: 10 });
    expect(JSON.stringify([team, logs()])).not.toMatch(/sha256:|secret_hash|secretHash|token|swb_mcp_[a-f0-9]{16}\./);
    expect(await session('mcpRevokeKey', target, '3', 'admin')).toMatchObject({ alreadyRevoked: false });
    expect(await session('mcpRevokeKey', target)).toMatchObject({ alreadyRevoked: true });
    expect(await rpc(token, ping)).toMatchObject({ status: 401 });
    const replacement = await issue();
    sql.prepare("UPDATE sw_mcp_api_keys SET expires_at='2000-01-01' WHERE key_id=?").run(replacement.key.keyId);
    expect(await rpc(replacement.token, ping)).toMatchObject({ status: 401 });
    const audit = await session('mcpListAudit', target, '3', 'admin');
    expect(audit).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({
      keyId: key.keyId, actionKind: 'admin_revoke', status: 'ok',
    })]) });
    expect(() => sql.exec('DELETE FROM sw_mcp_audit_logs')).toThrow('append-only');
    expect(() => sql.exec("UPDATE sw_mcp_audit_logs SET status='ok'")).toThrow('append-only');
  });

  it('rolls key mutations back when the audit insert fails', async () => {
    const { sql, issue } = await fixture();
    sql.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON sw_mcp_audit_logs WHEN NEW.status='ok' BEGIN SELECT RAISE(ABORT,'fail'); END");
    await expect(issue()).rejects.toThrow('500');
    expect(sql.prepare('SELECT COUNT(*) AS n FROM sw_mcp_api_keys').get()?.n).toBe(0);
  });

  it('uses separate sliding windows for each key and tier', async () => {
    const { limited, issue, logs } = await fixture();
    const gateway = limited();
    const first = 'Bearer ' + (await issue()).token;
    const second = 'Bearer ' + (await issue()).token;
    const time = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    expect(await gateway(first, call(read.name))).toMatchObject({ status: 200 });
    expect(await gateway(first, call('old_read'))).toMatchObject({ status: 429, body: { error: { code: -32029 } } });
    expect(logs().at(-1)).toMatchObject({ status: 'denied', denied_reason: 'Rate limit exceeded' });
    expect(await gateway(second, call(read.name))).toMatchObject({ status: 200 });
    expect(await gateway(first, call(write.name))).toMatchObject({ status: 200 });
    expect(await gateway(first, call(write.name))).toMatchObject({ status: 429 });
    time.mockReturnValue(Date.now() + 60_000);
    expect(await gateway(first, call(read.name))).toMatchObject({ status: 200 });
  });

  it.each([[10, 1000], [undefined, 15000], [90000, 50000]])('aborts a stalled tool with timeout %s', async (timeoutMs, ms) => {
    const abort = vi.fn();
    const { issue, rpc, logs } = await fixture([{ ...read, timeoutMs, execute: async (_, { signal }) =>
      new Promise(() => signal.addEventListener('abort', abort)) }]);
    const { token } = await issue();
    vi.useFakeTimers();
    const result = rpc(token, call(read.name));
    await vi.advanceTimersByTimeAsync(ms! - 1);
    expect(abort).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toMatchObject({ status: 504, body: { error: { message: 'Tool timeout' } } });
    expect(abort).toHaveBeenCalledOnce();
    expect(logs().at(-1)).toMatchObject({ duration_ms: ms, status: 'error' });
  });

  it('scrubs nested fields and text and never stores tool payloads or exceptions', async () => {
    const pem = ['-----BEGIN', 'PRIVATE KEY-----', 'sample', '-----END', 'PRIVATE KEY-----'].join(' ');
    const memo = ['contact@example.org', '1' + '38' + '0'.repeat(8), '/home' + '/sample/path', pem];
    const fields = Object.fromEntries(['password', 'secret', 'accessToken', 'apiKey', 'cookie', 'Authorization']
      .map(k => [k, 'hidden']));
    expect(redactMcpResult([{ ...fields, safe: memo }])).toEqual([{ safe: memo.map(() => '[redacted]') }]);
    const { issue, rpc, logs } = await fixture([{ ...read, execute: async args => {
      if (args.fail) throw new Error('hidden');
      return { items: [{ ...fields, memo, note: args.note }] };
    } }]);
    const { token } = await issue();
    const response = await rpc(token, call(read.name, { note: token }));
    expect(JSON.stringify(response)).toContain('[redacted]');
    const failed = await rpc(token, call(read.name, { fail: true }));
    expect(failed).toMatchObject({ status: 500 });
    const serialized = JSON.stringify([response, failed, logs()]);
    for (const value of [...memo, token, 'hidden']) expect(serialized).not.toContain(value);
  });

  it('deduplicates keys by key_id with primary precedence when legacy table coexists', async () => {
    const { sql, issue, session } = await fixture();
    const first = await issue();
    const second = await issue();
    sql.exec('CREATE TABLE rd_mcp_api_keys AS SELECT * FROM sw_mcp_api_keys');
    sql.prepare("UPDATE rd_mcp_api_keys SET name='Legacy copy' WHERE key_id=?").run(first.key.keyId);
    sql.prepare('DELETE FROM sw_mcp_api_keys WHERE key_id=?').run(second.key.keyId);
    const listed = await session<{ items: Array<{ keyId: string; name: string; source: string }>; total: number; activeCount: number }>('mcpListKeys');
    expect(listed.total).toBe(2);
    expect(listed.activeCount).toBe(2);
    expect(listed.items).toHaveLength(2);
    const primaryItem = listed.items.find(item => item.keyId === first.key.keyId);
    const legacyItem = listed.items.find(item => item.keyId === second.key.keyId);
    expect(primaryItem).toMatchObject({ name: 'Local', source: 'primary' });
    expect(legacyItem).toMatchObject({ name: 'Local', source: 'legacy' });
  });

  it('swallows late rejections from timed-out tools without unhandledRejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    try {
      const { issue, rpc } = await fixture([{
        ...read,
        timeoutMs: 1000,
        execute: async (_, { signal }) => new Promise((_, reject) => {
          signal.addEventListener('abort', () => {
            queueMicrotask(() => reject(new Error('late abort rejection')));
          });
        }),
      }]);
      const { token } = await issue();
      vi.useFakeTimers();
      const pending = rpc(token, call(read.name));
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toMatchObject({ status: 504, body: { error: { message: 'Tool timeout' } } });
      await Promise.resolve();
      await Promise.resolve();
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('scoped attachments', () => {
  const scope = { domain: 'demo', entityType: 'note', entityId: '17' };
  const input = { ...scope, filename: "sample (1).txt", mimeType: 'text/plain', contentBase64: 'YWJj' };
  async function setup() {
    const host = await fixture();
    const files = new Map<string, Uint8Array>();
    const api = serverAttachments(host.app);
    api.useStorage({
      read: async key => files.get(key),
      async putIfAbsent(key, value) {
        if (files.has(key)) return false;
        files.set(key, value);
        return true;
      },
      async remove(key) { files.delete(key); },
    });
    const unregister = api.registerDomain(scope.domain, {
      canListViaMcp: actor => actor.roles.includes('editor'),
      canAccess: async ({ roles }, record) => record.entityId === scope.entityId &&
        (roles.includes('member') || roles.includes('admin')),
    });
    async function invoke(name: string, params: object, user = '1', role = 'member') {
      const post = ['attachmentsRegister', 'attachmentsDelete'].includes(name);
      const ctx = { ...host.context(name, post ? 'POST' : 'GET', post ? params : undefined, user, role),
        query: post ? {} : { ...params } };
      await host.actions[name]!(ctx, next);
      expect(ctx.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
      return ctx;
    }
    const register = async (extra = {}) => {
      const { body } = await invoke('attachmentsRegister', { ...input, ...extra });
      return (body as { data: AttachmentMetadata }).data;
    };
    return { ...host, files, api, unregister, invoke, register };
  }

  it('requires live membership and an explicit policy, including on direct calls and nested resources', async () => {
    const { guard, context, api, unregister, files, invoke, register, roles } = await setup();
    const direct = context('list', 'GET');
    direct.action.resourceName = 'users.sw_attachments';
    await expect(guard(direct, next)).rejects.toThrow('403');
    await expect(api.list({}, scope)).rejects.toMatchObject({ status: 401 });
    await expect(invoke('attachmentsList', scope, '2', 'admin')).rejects.toThrow('403');
    await expect(register({ entityId: '18' })).rejects.toThrow('403');
    await expect(register({ domain: 'other' })).rejects.toThrow('403');
    await expect(register({ filename: '../file' })).rejects.toThrow('400');
    await expect(register({ filename: 'file\r\nHeader' })).rejects.toThrow('400');
    await expect(register({ mimeType: 'text/html' })).rejects.toThrow('400');
    await expect(register({ mimeType: 'image/png' })).rejects.toThrow('400');
    await expect(register({ contentBase64: 'bad!' })).rejects.toThrow('400');
    await expect(register({ storageKey: 'file-x' })).rejects.toThrow('400');
    await expect(register({ sha256: '0'.repeat(64) })).rejects.toThrow('400');
    unregister();
    api.registerDomain('demo', { canAccess() { throw new Error('unavailable'); } });
    await expect(register()).rejects.toThrow('403');
    roles.delete('1');
    await expect(invoke('attachmentsList', scope)).rejects.toThrow('403');
    expect(files.size).toBe(0);
  });

  it('paginates only visible records, protects originals and soft deletes with immutable audit', async () => {
    const { invoke, register, files, sql } = await setup();
    const first = await register();
    const shared = await register({ visibility: 'domain' });
    expect(first).toMatchObject({ uploadedBy: '1', sha256: createHash('sha256').update('abc').digest('hex'),
      sizeBytes: 3, thumbnailStatus: 'unsupported', encryptedFlag: false });
    expect(first).not.toHaveProperty('storage_key');
    expect((await invoke('attachmentsList', { ...scope, limit: '1' })).body).toMatchObject({ data: { hasMore: true } });
    expect((await invoke('attachmentsList', { ...scope, offset: 1 })).body).toMatchObject({ data: { hasMore: false } });
    expect((await invoke('attachmentsList', scope, '2')).body).toEqual({ data: { items: [shared], hasMore: false } });
    for (const name of ['attachmentsGet', 'attachmentsThumbnail', 'attachmentsDelete']) {
      await expect(invoke(name, { id: first.id }, '2')).rejects.toThrow('403');
    }
    const query = { id: shared.id };
    await expect(invoke('attachmentsDelete', query, '2')).rejects.toThrow('403');
    const ctx = await invoke('attachmentsGet', query, '2');
    expect(ctx.body).toEqual(Buffer.from('abc'));
    expect(ctx.set).toHaveBeenCalledWith('Content-Type', 'text/plain');
    expect(ctx.set).toHaveBeenCalledWith('Content-Disposition', "attachment; filename*=UTF-8''sample%20%281%29.txt");
    expect(ctx.set).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    files.set('file-' + first.id, Buffer.from('xyz'));
    await expect(invoke('attachmentsGet', { id: first.id })).rejects.toThrow('500');
    await invoke('attachmentsDelete', query, '3', 'admin');
    await invoke('attachmentsDelete', { id: first.id });
    await expect(invoke('attachmentsGet', query)).rejects.toThrow('404');
    expect((await invoke('attachmentsList', scope)).body).toMatchObject({ data: { items: [] } });
    const audit = sql.prepare("SELECT * FROM sw_governance_audit_logs WHERE target_type='attachment' ORDER BY id").all();
    expect(audit.map(a => a.action)).toEqual(['attachmentsRegister', 'attachmentsRegister', 'attachmentsDelete', 'attachmentsDelete']);
    expect(JSON.stringify(audit)).not.toContain('sample');
    expect(() => sql.exec('DELETE FROM sw_governance_audit_logs')).toThrow('append-only');
  });

  it('rolls back a failed audit with registration and deletion', async () => {
    const { register, files, sql, invoke } = await setup();
    const record = await register();
    sql.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON sw_governance_audit_logs BEGIN SELECT RAISE(ABORT, 'failed'); END");
    await expect(register()).rejects.toThrow('500');
    await expect(invoke('attachmentsDelete', { id: record.id })).rejects.toThrow('500');
    expect(files.size).toBe(1);
    expect(sql.prepare('SELECT id,deleted_at FROM sw_attachments').all()).toEqual([{ id: record.id, deleted_at: null }]);
  });

  it('never renders encrypted files and caches previews only after authorization', async () => {
    const { register, invoke, api, sql } = await setup();
    const renderer = vi.fn(async () => Buffer.from('89504e470d0a1a0a', 'hex'));
    api.registerRenderer('text/plain', renderer);
    const record = await register();
    expect(record.thumbnailStatus).toBe('pending');
    const query = { id: record.id };
    const preview = await invoke('attachmentsThumbnail', query);
    expect(preview.set).toHaveBeenCalledWith('Content-Type', 'image/png');
    expect(preview.set).toHaveBeenCalledWith('Content-Disposition', 'inline; filename="thumbnail.png"');
    expect(preview.set).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    expect((await invoke('attachmentsThumbnail', query)).body).toEqual(preview.body);
    await expect(invoke('attachmentsThumbnail', query, '2')).rejects.toThrow('403');
    expect(sql.prepare('SELECT thumbnail_status, thumbnail_key FROM sw_attachments').get())
      .toMatchObject({ thumbnail_status: 'ready', thumbnail_key: 'thumb-' + record.sha256 + '-256-png' });
    const encrypted = await register({ encryptedFlag: true });
    expect(encrypted).toMatchObject({ encryptedFlag: true, thumbnailStatus: 'unsupported' });
    expect((await invoke('attachmentsThumbnail', { id: encrypted.id })).body).toEqual({ data: { status: 'unsupported' } });
    expect(renderer).toHaveBeenCalledTimes(1);
  });

  it('exposes only an opted-in read tool, with per-domain and per-record checks', async () => {
    const { api, app, issue, rpc, roles, context, unregister } = await setup();
    const record = await api.register(context('upload', 'POST'), input);
    const name = 'shell_attachments_list';
    const registry = serverMcpRegistry(app);
    expect(registry.resolveTool(name, actor).status).toBe('denied');
    const tools = registry.listToolsForActor({ ...actor, roles: ['editor'] }).filter(tool => tool.domainId === 'shell');
    expect(tools.map(tool => [tool.name, tool.tier])).toEqual([
      [name, 'read'], ['shell_delegations_list', 'read'], ['shell_notifications_list', 'read'],
      ['shell_blueprints_summary', 'read'],
    ]);
    const { token } = await issue();
    const { body } = await rpc(token, call(name, scope));
    expect(JSON.stringify(body)).toContain(record.id);
    expect(JSON.stringify(body)).not.toContain('file-' + record.id);
    api.registerDomain('other', { canAccess: () => true });
    expect(await rpc(token, call(name, { ...scope, domain: 'other' }))).toMatchObject({ body: { error: {} } });
    roles.set('1', ['member']);
    expect(await rpc(token, call(name, scope))).toMatchObject({ status: 403 });
    unregister();
    expect(registry.resolveTool(name, { ...actor, roles: ['editor'] }).status).toBe('denied');
  });
});

describe('delegations and notification deliveries', () => {
  const leave = { delegateUserId: '2', domains: ['planning'], reason: 'Leave',
    startsAt: '2020-01-01T00:00:00Z', endsAt: '2090-01-01T00:00:00Z' };
  const reminder = { domain: 'planning', objectId: 'task-1', recipientUserId: '1', dedupeKey: 'first', title: 'Review' };
  const request = { ...reminder, eventType: 'approval_request' as const };
  const create = 'delegationsCreate';
  const revoke = 'delegationsRevoke';
  const list = 'notificationsList';
  const remind = 'notificationsRemind';
  type Page = { items: { id: string; status: string }[]; hasMore: boolean };

  it('resolves only one hop within the domain and half-open window, and handles revoked and corrupted links', async () => {
    const { app, session, sql } = await fixture();
    const resolve = (at?: string) => resolveEffectiveApprover(app, 1, 'planning', at);
    await expect(session(create, { ...leave, delegateUserId: 1 })).rejects.toThrow('400');
    await expect(session(create, { ...leave, endsAt: leave.startsAt })).rejects.toThrow('400');
    const { id } = await session<{ id: string }>(create, leave);
    expect(await resolve('2019-12-31T23:59:59Z')).toBe('1');
    expect(await resolve(leave.startsAt)).toBe('2');
    expect(await resolve(leave.endsAt)).toBe('1');
    expect(await resolveEffectiveApprover(app, '1', 'hub')).toBe('1');
    await expect(session(create, { ...leave, delegateUserId: 1, domains: ['*'] }, '2')).rejects.toThrow('400');
    await session(create, { ...leave, delegateUserId: 3, domains: ['*'] }, '2');
    expect(await resolve()).toBe('2');
    await expect(session(create, { ...leave, delegateUserId: 1 }, '3')).rejects.toThrow('400');
    sql.exec("UPDATE sw_approval_delegations SET delegate_user_id='1' WHERE delegator_user_id='2'");
    expect(await resolve()).toBe('1');
    await expect(session(revoke, { id }, '2')).rejects.toThrow('403');
    await session(revoke, { id });
    await expect(session(revoke, { id })).rejects.toThrow('409');
    expect(await resolve()).toBe('1');
    expect(sql.prepare('SELECT action FROM sw_governance_audit_logs ORDER BY id').all().map(row => row.action))
      .toEqual([create, create, revoke]);
  });

  it('protects native resources and checks session, live membership and delegated administration', async () => {
    const { session, guard, context, actions, roles, allow } = await fixture();
    expect(allow).toHaveBeenCalledWith('workbenchShell', ['delegationsList', create, revoke, list, remind], 'loggedIn');
    for (const table of ['sw_approval_delegations', 'sw_notification_deliveries']) {
      const ctx = context('list', 'GET');
      ctx.action.resourceName = 'users.' + table;
      await expect(guard(ctx, next)).rejects.toThrow('403');
    }
    await expect(actions[remind]!(context(remind, 'GET'), next)).rejects.toThrow('405');
    await expect(session(list, {}, '')).rejects.toThrow('401');
    await expect(session(list, { userId: 1 }, '3', 'admin')).rejects.toThrow('403');
    await expect(session('delegationsList', { userId: 1 }, '2')).rejects.toThrow('403');
    await expect(session(create, { ...leave, delegatorUserId: '1' }, '3')).rejects.toThrow('403');
    await expect(session(remind, reminder, '2')).rejects.toThrow('403');
    const past = { ...leave, delegatorUserId: 1, endsAt: '2021-01-01T00:00:00Z' };
    const record = await session<{ id: string }>(create, past, '3', 'admin');
    for (const id of ['1', '2']) {
      expect(await session('delegationsList', {}, id)).toMatchObject({ items: [{ id: record.id, status: 'expired' }] });
    }
    expect(await session('delegationsList', { userId: 1 }, '3', 'admin')).toMatchObject({ items: [{ id: record.id }] });
    expect(await session('delegationsList', {}, '3', 'admin')).toMatchObject({ items: [] });
    roles.delete('2');
    await expect(session(create, leave)).rejects.toThrow('403');
  });

  it('routes reminders to the delegate, deduplicates across retries and limits each recipient and object', async () => {
    const { session, sql, app } = await fixture();
    await session(create, { ...leave, domains: ['*'] });
    const send = (values: object) => session<{ id: string }>(remind, { ...reminder, ...values }, '3', 'admin');
    await expect(send({ dedupeKey: '' })).rejects.toThrow('400');
    await expect(send({ actionUrl: '//example.org' })).rejects.toThrow('400');
    const first = await send({});
    expect(first).toMatchObject({ status: 'sent' });
    expect(await send({})).toEqual(first);
    await expect(send({ dedupeKey: 'second', channel: 'im_card' })).rejects.toThrow('409');
    await expect(send({ dedupeKey: 'third', recipientUserId: 2 })).rejects.toThrow('409');
    await send({ objectId: 'task-2', dedupeKey: 'other' });
    expect(await session(list)).toMatchObject({ items: [] });
    const filter = { domain: 'planning', eventType: 'reminder', status: 'sent', limit: '1' };
    const page = await session<Page>(list, filter, '2');
    expect(page).toMatchObject({ items: [{ recipientUserId: '1', effectiveRecipientUserId: '2' }], hasMore: true });
    const last = await session<Page>(list, { ...filter, offset: 1 }, '2');
    expect(last.hasMore).toBe(false);
    expect(last.items[0]?.id).not.toBe(page.items[0]?.id);
    for (const input of [{ status: 'failed' }, { domain: 'hub' }, { eventType: 'mention' }]) {
      expect(await session(list, input, '2')).toMatchObject({ items: [] });
    }
    expect(sql.prepare("SELECT id FROM sw_governance_audit_logs WHERE action='notificationsRemind'").all()).toHaveLength(2);
    sql.exec("UPDATE sw_notification_deliveries SET created_at='2020-01-01T00:00:00.000Z'");
    serverNotifications(app).registerDomain('planning', { canRemind: actor => actor.userId === '2' });
    expect(await session(remind, { ...reminder, dedupeKey: 'later' }, '2')).toMatchObject({ status: 'sent' });
  });

  it('commits the audit before external dispatch and rolls back the queue on an audit failure', async () => {
    const { app, sql, session } = await fixture();
    const send = vi.fn(async () => {});
    serverNotifications(app).registerChannelAdapter('im_card', send);
    sql.exec("CREATE TRIGGER fail_log BEFORE INSERT ON sw_governance_audit_logs BEGIN SELECT RAISE(ABORT,'fail'); END");
    await expect(session(remind, { ...reminder, channel: 'im_card' })).rejects.toThrow('500');
    await expect(session(create, leave)).rejects.toThrow('500');
    expect(sql.prepare('SELECT id FROM sw_notification_deliveries').all()).toEqual([]);
    expect(sql.prepare('SELECT id FROM sw_approval_delegations').all()).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  it('uses safe external defaults and durable exponential retries without disclosing adapter errors', async () => {
    const { app, session, sql } = await fixture();
    const api = serverNotifications(app);
    expect(await api.send({ ...request, channel: 'webhook' })).toMatchObject({ status: 'suppressed' });
    const adapter = vi.fn(async () => {}).mockRejectedValueOnce(new Error('internal')).mockRejectedValueOnce(new Error('internal'));
    api.registerChannelAdapter('im_card', adapter);
    const card = { ...request, channel: 'im_card', dedupeKey: 'card' };
    vi.useFakeTimers({ toFake: ['Date'] });
    const failed = await api.send(card);
    expect(failed).toMatchObject({ status: 'failed', retryCount: 1 });
    expect(await api.send(card)).toEqual(failed);
    expect(await api.dispatchDue()).toEqual([]);
    vi.advanceTimersByTime(30_000);
    expect(await api.dispatchDue()).toEqual([{ ...failed, retryCount: 2 }]);
    expect(JSON.stringify(sql.prepare('SELECT * FROM sw_notification_deliveries').all())).not.toContain('internal');
    vi.advanceTimersByTime(59_999);
    expect(await api.dispatchDue()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(await api.dispatchDue()).toEqual([{ ...failed, retryCount: 2, status: 'sent' }]);
    expect(adapter).toHaveBeenCalledTimes(3);
    expect(adapter).toHaveBeenCalledWith(expect.objectContaining({ ...card, id: failed.id }));
    expect(await session(list, { status: 'sent' })).toMatchObject({ items: [{ id: failed.id, errorMessage: null }] });
  });

  it('requires an authorized, still-effective approver and consumes a card only once', async () => {
    const { app, session, context, sql } = await fixture();
    const api = serverNotifications(app);
    const { id } = await session<{ id: string }>(create, leave);
    const card = await api.send(request);
    const decide = vi.fn(async () => true).mockResolvedValueOnce(false);
    api.registerDomain('planning', { decide });
    const approve = (user: string, delivery = card.id) =>
      api.handleApproval(context('decision', 'POST', {}, user), { id: delivery, decision: 'approve' });
    await expect(approve('1')).rejects.toMatchObject({ status: 403 });
    await expect(approve('2')).rejects.toMatchObject({ status: 403 });
    await approve('2');
    await expect(approve('2')).rejects.toMatchObject({ status: 409 });
    expect(decide).toHaveBeenCalledTimes(2);
    expect(sql.prepare("SELECT actor_user_id FROM sw_governance_audit_logs WHERE action='notificationsApproval'").get())
      .toMatchObject({ actor_user_id: 2 });
    const stale = await api.send({ ...request, dedupeKey: 'stale' });
    await session(revoke, { id });
    await expect(approve('2', stale.id)).rejects.toMatchObject({ status: 403 });
  });

  it('exposes only personal reads through the gateway without reasons or raw payloads', async () => {
    const { app, session, issue, rpc } = await fixture();
    const { token } = await issue();
    const { id } = await session<{ id: string }>(create, leave);
    const api = serverNotifications(app);
    const foreign = await api.send(request);
    const mine = await api.send({ ...request, eventType: 'mention', dedupeKey: 'mine', payload: { ref: 'hidden' } });
    const delegations = await rpc(token, call('shell_delegations_list'));
    expect(delegations.status).toBe(200);
    expect(JSON.stringify(delegations.body)).toContain(id);
    expect(JSON.stringify(delegations.body)).not.toContain(leave.reason);
    const notifications = await rpc(token, call('shell_notifications_list'));
    expect(notifications.status).toBe(200);
    expect(JSON.stringify(notifications.body)).toContain(mine.id);
    expect(JSON.stringify(notifications.body)).not.toContain(foreign.id);
    expect(JSON.stringify(notifications.body)).not.toContain('hidden');
    for (const name of ['shell_delegations_list', 'shell_notifications_list']) {
      expect((await rpc(token, call(name, { userId: 2 }))).body).toHaveProperty('error');
    }
    expect((await rpc(token, call('shell_notifications_remind'))).status).toBe(404);
  });
});

describe('security guard', () => {
  const download = { domain: 'demo', actionType: 'download', resourceType: 'report', resourceId: 'report-42',
    requireSignedOff: true } as const;
  const exporting = { ...download, signOffStatus: 'approved', actionType: 'export' } as const;
  const list = 'securityGuardEventsList';
  const summary = 'securityGuardSummary';
  const tool = 'shell_security_guard_summary';

  it('requires live session grants and commits denials before rejecting unsigned access', async () => {
    const { app, context, sql, roles } = await fixture();
    const { evaluateResourceAccess: evaluate, buildWatermarkPayload } = serverSecurityGuard(app);
    const ctx = context('report', 'GET');
    await expect(evaluate({}, download)).rejects.toMatchObject({ status: 401 });
    await expect(evaluate(context('report', 'GET', {}, '1', 'admin'), download)).rejects.toMatchObject({ status: 403 });
    await expect(evaluate(ctx, download)).rejects.toMatchObject({ status: 403, reason_code: 'SIGN_OFF_REQUIRED' });
    expect(sql.prepare('SELECT decision,actor_user_id,actor_roles,watermark_digest,reason_code FROM sw_security_guard_events ORDER BY rowid').all())
      .toMatchObject([
        { decision: 'deny', actor_user_id: null, reason_code: 'AUTHENTICATION_REQUIRED' },
        { decision: 'deny', reason_code: 'VERIFIED_ROLE_REQUIRED' },
        { decision: 'deny', actor_user_id: '1', actor_roles: '["member"]', watermark_digest: null, reason_code: 'SIGN_OFF_REQUIRED' },
      ]);
    const result = await evaluate(ctx, { ...download, signOffStatus: 'approved' });
    const row = sql.prepare("SELECT * FROM sw_security_guard_events WHERE decision='allow'").get()!;
    const instant = new Date(String(row.created_at));
    expect(result.watermark.watermark_digest).toMatch(/^[0-9a-f]{64}$/);
    expect(result.watermark.text).toContain(result.watermark.watermark_digest.slice(0, 24));
    expect(result.watermark.text).not.toContain(download.resourceId);
    expect(result.watermark).toEqual(buildWatermarkPayload(actor, download, instant));
    expect(result.watermark.watermark_digest).toBe(row.watermark_digest);
    expect(buildWatermarkPayload({ ...actor, userId: '2' }, download, instant)).not.toEqual(result.watermark);
    roles.delete('1');
    await expect(evaluate(ctx, exporting)).rejects.toMatchObject({ status: 403 });
  });

  it('keeps sign-off exemptions domain-local and treats policy exceptions as denials', async () => {
    const { app, context, sql } = await fixture();
    const api = serverSecurityGuard(app);
    const ctx = context('report', 'GET');
    const editor = context('report', 'GET', {}, '1', 'editor');
    api.configureDomain('demo', { exemptRoles: ['editor'] });
    const hook = vi.fn(async (verified, request) => verified.roles.includes('editor') && request.actionType === 'download');
    const unregister = serverSecurityGuard({ resourceManager: app.resourceManager }).registerPolicyHook('demo', hook);
    await expect(api.evaluateResourceAccess(ctx, download)).rejects.toMatchObject({ reason_code: 'SIGN_OFF_REQUIRED' });
    expect(hook).not.toHaveBeenCalled();
    expect(await api.evaluateResourceAccess(editor, download)).toMatchObject({ decision: 'allow' });
    expect(hook).toHaveBeenCalledWith({ userId: '1', roles: ['editor'] }, download);
    await expect(api.evaluateResourceAccess(editor, { ...download, domain: 'other' }))
      .rejects.toMatchObject({ reason_code: 'SIGN_OFF_REQUIRED' });
    await expect(api.evaluateResourceAccess(editor, exporting)).rejects.toMatchObject({ reason_code: 'POLICY_DENIED' });
    unregister();
    api.registerPolicyHook('demo', () => { throw new Error('internal'); });
    await expect(api.evaluateResourceAccess(editor, download)).rejects.toMatchObject({ reason_code: 'POLICY_ERROR' });
    expect(sql.prepare("SELECT reason_code FROM sw_security_guard_events WHERE reason_code LIKE 'POLICY_%' ORDER BY rowid").all())
      .toEqual([{ reason_code: 'POLICY_DENIED' }, { reason_code: 'POLICY_ERROR' }]);
    await expect(api.evaluateResourceAccess(editor, { ...download, exportLimit: 99 } as typeof download))
      .rejects.toMatchObject({ status: 400 });
  });

  it('limits concurrent exports per user and domain and counts only current-window allows', async () => {
    const { app, context, sql, session } = await fixture();
    const api = serverSecurityGuard(app);
    api.configureDomain('demo', { exportLimit: 1, windowMs: 1000 });
    const ctx = context('report', 'GET');
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = Date.now();
    const attempts = await Promise.allSettled([1, 2, 3].map(resourceId =>
      api.evaluateResourceAccess(ctx, { ...exporting, resourceId })));
    expect(attempts.filter(a => a.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter(a => a.status === 'rejected')).toMatchObject(Array(2).fill({
      reason: { status: 429, reason_code: 'EXPORT_RATE_LIMITED' },
    }));
    expect(sql.prepare("SELECT reason_code,watermark_digest FROM sw_security_guard_events WHERE decision='rate_limited'").all())
      .toEqual(Array(2).fill({ reason_code: 'EXPORT_RATE_LIMITED', watermark_digest: null }));
    expect(await api.evaluateResourceAccess(context('report', 'GET', {}, '2'), exporting)).toMatchObject({ decision: 'allow' });
    expect(await api.evaluateResourceAccess(ctx, { ...exporting, domain: 'other' })).toMatchObject({ decision: 'allow' });
    expect(await api.evaluateResourceAccess(ctx, { ...exporting, actionType: 'preview' })).toMatchObject({ decision: 'allow' });
    vi.setSystemTime(start + 1000);
    expect(await api.evaluateResourceAccess(ctx, exporting)).toMatchObject({ decision: 'allow' });
    await expect(api.evaluateResourceAccess(ctx, download)).rejects.toMatchObject({ status: 403 });
    expect(await session(summary, {}, '3', 'admin')).toMatchObject({
      byDecision: { allow: 5, deny: 1, rate_limited: 2 }, blockedByDomain: { demo: 3 }, recentRateLimited: 2,
    });
    vi.setSystemTime(start + 86_400_001);
    expect(await session(summary, {}, '3', 'admin')).toMatchObject({ recentRateLimited: 0 });
  });

  it('protects the ledger from raw access, edits, removal and replacement and fails closed on audit failure', async () => {
    const { app, guard, context, sql } = await fixture();
    const ctx = context('report', 'GET');
    const api = serverSecurityGuard(app);
    await api.evaluateResourceAccess(ctx, exporting);
    for (const resourceName of ['sw_security_guard_events', 'users.sw_security_guard_events']) {
      await expect(guard({ ...ctx, action: { resourceName } }, next)).rejects.toThrow('403');
    }
    for (const statement of [
      "UPDATE sw_security_guard_events SET decision='deny'", 'DELETE FROM sw_security_guard_events',
      'INSERT OR REPLACE INTO sw_security_guard_events SELECT * FROM sw_security_guard_events',
    ]) expect(() => sql.exec(statement)).toThrow('append-only');
    sql.exec("CREATE TRIGGER fail_event BEFORE INSERT ON sw_security_guard_events BEGIN SELECT RAISE(ABORT,'offline'); END");
    await expect(api.evaluateResourceAccess(ctx, exporting)).rejects.toThrow('offline');
  });

  it('authorizes active admins only, validates filters and exposes only aggregates via MCP', async () => {
    const { app, context, session, actions, rpc, issue } = await fixture();
    for (const name of [list, summary]) {
      await expect(session(name)).rejects.toThrow('403');
      await expect(session(name, {}, '3', 'member')).rejects.toThrow('403');
      await expect(actions[name]!({ ...context(name, 'GET'), state: undefined }, next)).rejects.toThrow('401');
      await expect(actions[name]!(context(name, 'POST', {}, '3', 'admin'), next)).rejects.toThrow('405');
    }
    const api = serverSecurityGuard(app);
    const ctx = context('report', 'GET');
    await api.evaluateResourceAccess(ctx, { ...exporting, actionType: 'batch_read' });
    await api.evaluateResourceAccess(ctx, exporting);
    await api.evaluateResourceAccess(ctx, { ...exporting, resourceId: 'second' });
    await api.evaluateResourceAccess(ctx, { ...exporting, domain: 'other' });
    await expect(api.evaluateResourceAccess(ctx, { ...download, actionType: 'export' })).rejects.toMatchObject({ status: 403 });
    const filters = { domain: 'demo', decision: 'allow', actionType: 'export', limit: 1 };
    const page = (offset: number) => session<{ items: { resourceId: string }[] }>(list, { ...filters, offset }, '3', 'admin');
    const first = await page(0);
    const second = await page(1);
    expect(first).toMatchObject({ hasMore: true, items: [{ actorRoles: ['member'], actorUserId: '1' }] });
    expect(second).toMatchObject({ hasMore: false });
    expect([...first.items, ...second.items].map(row => row.resourceId).sort()).toEqual(['report-42', 'second']);
    await expect(session(list, { actionType: 'unknown' }, '3', 'admin')).rejects.toThrow('400');
    await expect(session(list, { limit: 201 }, '3', 'admin')).rejects.toThrow('400');
    expect(await rpc((await issue()).token, call(tool))).toMatchObject({ status: 403 });
    const { token } = await session<Issued>('mcpCreateKey', { name: 'Local', ttlDays: 30 }, '3', 'admin');
    const result = await rpc(token, call(tool));
    expect(result.status).toBe(200);
    const body = result.body as { result: { content: { text: string }[] } };
    expect(JSON.parse(body.result.content[0]!.text)).toEqual({
      byDecision: { allow: 4, deny: 1, rate_limited: 0 }, blockedByDomain: { demo: 1 },
      recentRateLimited: 0, since: expect.any(String),
    });
  });
});
