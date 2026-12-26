import { createHash, randomBytes } from 'node:crypto';
import { shellFixture, type Issued } from './shell-fixture';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  serverNotifications, resolveEffectiveApprover, createMcpRegistry, serverMcpRegistry, serverAttachments, type AttachmentMetadata,
  type McpToolActor, type McpToolDefinition, type McpToolProvider,
} from '../src/server';
import { serverBlueprintRegistry, serverSecurityGuard, serverWorkbenchRegistry,
  serverMcpRegistry as sharedRegistry } from '../src/shared/server-registry';
import { redactMcpResult } from '../src/server/mcp-privacy';
import { McpError } from '../src/server/mcp-keys';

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
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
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
const fixture = (tools = provider.tools) => shellFixture({ ...provider, tools });

function insertMigrated(sql: Awaited<ReturnType<typeof fixture>>['sql'], keyId = 'abcdef0123456789') {
  const token = randomBytes(32).toString('base64url');
  const digest = createHash('sha256').update(token).digest('hex');
  sql.prepare(`INSERT INTO sw_mcp_migrated_keys
    (key_id,key_prefix,token_sha256,user_id,source_system,name,call_count,created_at)
    VALUES (?,?,?,1,'migrated','Imported',0,?)`).run(keyId, token.slice(0, 10), digest, new Date().toISOString());
  return { keyId, token, digest };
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
    for (const id of [spec.id, 'other']) {
      serverWorkbenchRegistry(app).register({ id, shortName: id, basePath: '/' + id, group: 'strategy', menus: [] });
    }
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

  it('filters both blueprint tool names by the current actor, including explicit lookups after revocation', async () => {
    const { app, issue, rpc, roles } = await fixture();
    const registry = serverBlueprintRegistry(app);
    const domains = serverWorkbenchRegistry(app);
    domains.register({ id: 'sample', shortName: 'Sample', basePath: '/sample', group: 'strategy', menus: [] });
    domains.register({ id: 'rd', shortName: 'Product', basePath: '/plm', group: 'strategy', menus: [],
      requiredRoles: ['editor'] });
    registry.register({ id: 'sample', title: 'Sample', nodes: [] });
    registry.register({ id: 'plm', title: 'Product', nodes: [] });
    const [common, product] = registry.listSummaries();
    const { token } = await issue();
    const result = (data: unknown) => ({
      status: 200, body: { result: { content: [{ type: 'text', text: JSON.stringify(data) }] } },
    });
    expect(await rpc(token, call('shell_blueprints_list', { workbenchId: 'plm' }))).toMatchObject(result(product));
    roles.set('1', ['member']);
    for (const name of ['shell_blueprints_list', 'shell_blueprints_summary']) {
      expect(await rpc(token, call(name))).toMatchObject(result([common]));
      for (const workbenchId of ['plm', 'unknown']) {
        expect(await rpc(token, call(name, { workbenchId }))).toMatchObject(result(null));
      }
    }
  });

  it('locks down native REST and session actions and supports the protocol without host login', async () => {
    const { guard, context, actions, allow, issue, rpc } = await fixture();
    expect(allow).toHaveBeenCalledWith('workbenchShell',
      ['mcpListKeys', 'mcpCreateKey', 'mcpRevokeKey', 'mcpListAudit', 'mcpCatalog'], 'loggedIn');
    for (const table of ['sw_mcp_api_keys', 'sw_mcp_migrated_keys', 'sw_mcp_audit_logs']) {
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

  it('exposes no tools or new keys to gallery viewers and blocks old keys including aliases', async () => {
    const { roles, issue, session, rpc, sql } = await fixture();
    const { token } = await issue();
    const role = 'design_system_viewer';
    roles.set('1', [role, 'member', 'editor', 'root']);
    expect(await session('mcpCatalog', {}, '1', role)).toEqual({ domains: [], tools: [] });
    await expect(session('mcpCreateKey', { name: 'Local', ttlDays: 30 }, '1', role)).rejects.toThrow('403');
    expect(sql.prepare('SELECT COUNT(*) AS n FROM sw_mcp_api_keys').get()).toMatchObject({ n: 1 });
    expect(await rpc(token, call(read.name))).toMatchObject({ status: 200 });
    roles.set('1', [role]);
    expect(await rpc(token, { ...ping, method: 'tools/list' })).toMatchObject({ body: { result: { tools: [] } } });
    for (const name of ['old_read', read.name, write.name, 'shell_blueprints_summary']) {
      expect(await rpc(token, call(name))).toMatchObject({ status: 403 });
    }
    await expect(session('blueprintsList', {}, '1', role)).rejects.toThrow('403');
    await expect(session('notificationsList', {}, '1', role)).rejects.toThrow('403');
  });

  it('lists canonical names, honors active session roles and rechecks live DB grants on every bearer request', async () => {
    const { roles, users, issue, session, rpc, logs } = await fixture();
    const { token, key } = await issue();
    const personal = ['shell_delegations_list', 'shell_notifications_list', 'shell_blueprints_summary',
      'shell_feedback_list', 'shell_feedback_get', 'shell_feedback_create'].map(name => ({ name }));
    expect(await session('mcpCatalog')).toMatchObject({ domains: ['shell', 'demo'],
      tools: [...personal.map(tool => ({ ...tool, tier: tool.name === 'shell_feedback_create' ? 'controlled_write' : 'read' })),
        { name: read.name, tier: 'read' }] });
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

  it('authenticates whole migrated tokens, rechecks roles and never discloses the digest', async () => {
    const execute = vi.fn(read.execute);
    const { sql, roles, session, rpc, logs, limited } = await fixture([{ ...read, execute }]);
    const { token, keyId, digest } = insertMigrated(sql);
    expect(await limited()('bEaReR\t' + token, call(read.name))).toMatchObject({ status: 200 });
    const verified = execute.mock.calls[0]![1].actor;
    expect(verified).toMatchObject({ userId: '1', keyId, keyPrefix: token.slice(0, 10), roles: ['member', 'editor'] });
    expect(Object.isFrozen(verified)).toBe(true);
    expect(Object.isFrozen(verified.roles)).toBe(true);
    expect(logs().at(-1)).toMatchObject({ key_id: keyId, user_id: 1, status: 'ok', tool_name: read.name });
    for (const invalid of [token + 'x', token + ' extra', digest, token.slice(0, 31)]) {
      expect(await rpc(invalid, ping)).toMatchObject({ status: 401 });
    }
    const listed = await session('mcpListKeys');
    expect(listed).toMatchObject({ total: 1, activeCount: 1, items: [{
      keyId, source: 'migrated', expiresAt: null, status: 'active', callCount: 1, lastUsedAt: expect.any(String),
      revokeReason: '', keyPrefix: token.slice(0, 10),
    }] });
    expect(await session('mcpListKeys', {}, '2')).toMatchObject({ items: [], total: 0 });
    expect(await session('mcpListKeys', { scope: 'team' }, '3', 'admin')).toMatchObject(listed as object);
    roles.set('1', ['guest', 'anonymous']);
    expect(await rpc(token, ping)).toMatchObject({ status: 403 });
    expect(logs().at(-1)).toMatchObject({ key_id: keyId, user_id: 1, status: 'denied' });
    expect(sql.prepare('SELECT call_count FROM sw_mcp_migrated_keys').get()?.call_count).toBe(1);
    const output = JSON.stringify([listed, logs(), verified]);
    for (const value of [token, digest, 'token_sha256', 'scopes_json']) expect(output).not.toContain(value);
  });

  it.each([['1', 'member'], ['3', 'admin']])('allows %s to revoke a migrated key immediately', async (id, role) => {
    const { sql, rpc, session, logs } = await fixture();
    const { token, keyId } = insertMigrated(sql);
    await expect(session('mcpRevokeKey', { keyId }, '2')).rejects.toThrow('404');
    expect(await rpc(token, ping)).toMatchObject({ status: 200 });
    expect(await session('mcpRevokeKey', { keyId }, id, role)).toMatchObject({
      key: { keyId, source: 'migrated', status: 'revoked', revokedBy: id }, alreadyRevoked: false,
    });
    expect(logs().at(-1)).toMatchObject({ target_entity: 'sw_mcp_migrated_keys', target_id: keyId,
      action_kind: id === '1' ? 'write' : 'admin_revoke' });
    expect(await rpc(token, ping)).toMatchObject({ status: 401 });
    expect(await session('mcpListKeys')).toMatchObject({ activeCount: 0 });
  });

  it('checks migration expiry, issuance quota and optional table availability', async () => {
    const { sql, issue, rpc, session, limited } = await fixture();
    const { token } = insertMigrated(sql);
    for (const expiry of ['2000-01-01', 'invalid']) {
      sql.prepare('UPDATE sw_mcp_migrated_keys SET expires_at=?').run(expiry);
      expect(await rpc(token, ping)).toMatchObject({ status: 401 });
    }
    sql.exec("UPDATE sw_mcp_migrated_keys SET expires_at='2099-01-01'");
    expect(await rpc(token, ping)).toMatchObject({ status: 200 });
    sql.exec('UPDATE sw_mcp_migrated_keys SET expires_at=NULL');
    for (let i = 0; i < 9; i++) await issue();
    await expect(issue()).rejects.toThrow('409');
    sql.exec('DROP TABLE sw_mcp_migrated_keys');
    expect(await rpc(token, ping)).toMatchObject({ status: 401 });
    const native = await issue();
    expect(await limited()('bearer  ' + native.token, ping)).toMatchObject({ status: 200 });
    expect(await session('mcpListKeys')).toMatchObject({ total: 10, activeCount: 10 });
  });

  it('does not let a duplicate migrated ID bypass primary key ownership or revocation', async () => {
    const { sql, issue, rpc, session } = await fixture();
    const { key } = await issue();
    const { token } = insertMigrated(sql, key.keyId);
    sql.exec('UPDATE sw_mcp_migrated_keys SET user_id=2');
    expect(await rpc(token, ping)).toMatchObject({ status: 401 });
    expect(await session('mcpListKeys', {}, '2')).toMatchObject({ total: 0 });
    await session('mcpRevokeKey', { keyId: key.keyId });
    expect(await rpc(token, ping)).toMatchObject({ status: 401 });
  });

  it('authenticates and audits GET and DELETE without dispatching RPC or revoking the token', async () => {
    const { sql, rpc, actions, context, logs } = await fixture();
    const { token, keyId } = insertMigrated(sql);
    for (const method of ['GET', 'DELETE']) {
      expect(await rpc(token + 'x', undefined, method)).toMatchObject({ status: 401 });
      expect(logs().at(-1)).toMatchObject({ tool_name: method, status: 'denied' });
    }
    const ctx = { ...context('mcp', 'GET'), state: undefined, headers: { authorization: 'Bearer ' + token } };
    await actions.mcp!(ctx, next);
    expect(ctx).toMatchObject({ status: 200, body: expect.stringMatching(/^:.*\n\n$/) });
    expect(ctx.set).toHaveBeenCalledWith('Content-Type', 'text/event-stream');
    expect(logs().at(-1)).toMatchObject({ key_id: keyId, tool_name: 'GET', status: 'ok' });
    expect(await rpc(token, undefined, 'DELETE')).toEqual({ status: 204, body: null });
    expect(logs().at(-1)).toMatchObject({ key_id: keyId, tool_name: 'DELETE', status: 'ok' });
    expect(await rpc(token, ping, 'PUT')).toMatchObject({ status: 405 });
    expect(await rpc(token, ping)).toMatchObject({ status: 200 });
    expect(sql.prepare('SELECT call_count FROM sw_mcp_migrated_keys').get()?.call_count).toBe(3);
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

  it.each([
    { status: 404, code: 'BOM_NOT_FOUND', reason: '未找到对应的 SAP BOM', message: 'BOM_NOT_FOUND: 未找到对应的 SAP BOM', rpcCode: -32000 },
    { status: 409, code: 'BOM_TRUNCATED', reason: 'BOM_TRUNCATED\r\n内容不完整', message: 'BOM_TRUNCATED 内容不完整', rpcCode: -32000 },
    { status: 400, code: 'INVALID_INPUT', reason: '\t\0 ', message: 'INVALID_INPUT', rpcCode: -32602 },
    { status: 403, code: 'NO_ACCESS', reason: 'Denied', message: 'NO_ACCESS: Denied', rpcCode: -32000 },
    { status: 422, code: 'BAD_VALUE', reason: 'Invalid', message: 'BAD_VALUE: Invalid', rpcCode: -32602 },
  ])('returns only the public fields of a plugin $status error', async ({ status, code, reason, message, rpcCode }) => {
    const failure = Object.assign(new Error(reason), { status, code, data: { detail: 'internal' }, sql: 'internal' });
    const { issue, rpc, logs } = await fixture([{ ...read, execute: async () => { throw failure; } }]);
    expect(await rpc((await issue()).token, call(read.name, { note: 'raw payload' }))).toStrictEqual({
      status, body: { jsonrpc: '2.0', id: 1, error: { code: rpcCode, message, data: { code } } },
    });
    expect(logs().at(-1)).toMatchObject({ status: status === 403 ? 'denied' : 'error', denied_reason: message });
    expect(JSON.stringify(logs())).not.toMatch(/raw payload|internal|Error:/);
  });

  it('redacts business messages before limiting the single-line response and audit reason', async () => {
    const personal = ['sample@example.org', '138' + '0'.repeat(8), '/home' + '/sample/file', 'Bearer mock-example'];
    const reason = personal.join('\n') + '\u2028\u0001' + '文'.repeat(200);
    const code = 'INVALID_INPUT';
    const failure = Object.assign(new Error(reason), { status: 400, code });
    const { issue, rpc, logs } = await fixture([{ ...read, execute: async () => { throw failure; } }]);
    const message = 'INVALID_INPUT: [redacted] [redacted] [redacted] [redacted] '.padEnd(160, '文');
    expect(await rpc((await issue()).token, call(read.name))).toStrictEqual({
      status: 400, body: { jsonrpc: '2.0', id: 1, error: { code: -32602, message, data: { code } } },
    });
    expect(logs().at(-1)).toMatchObject({ status: 'error', denied_reason: message });
  });

  it('sanitizes local MCP errors and hides Zod issue details', async () => {
    const execute = vi.fn(read.execute)
      .mockRejectedValueOnce(new McpError(409, 'Conflict\ncontact@example.org', -32010, { code: 'CONFLICT', extra: 'internal' }))
      .mockRejectedValueOnce(new McpError(422, 'Invalid value'))
      .mockImplementationOnce(async () => z.string().parse({ internal: true }));
    const { issue, rpc, logs } = await fixture([{ ...read, execute }]);
    const { token } = await issue();
    for (const [status, error] of [
      [409, { code: -32010, message: 'Conflict [redacted]', data: { code: 'CONFLICT' } }],
      [422, { code: -32602, message: 'Invalid value' }],
      [400, { code: -32602, message: 'Invalid parameters' }],
    ] as const) {
      expect(await rpc(token, call(read.name))).toStrictEqual({ status, body: { jsonrpc: '2.0', id: 1, error } });
      expect(logs().at(-1)).toMatchObject({ status: 'error', denied_reason: error.message });
    }
  });

  it('keeps unrecognized, database and server errors opaque in responses and audit logs', async () => {
    const execute = vi.fn(read.execute);
    const { issue, rpc, logs } = await fixture([{ ...read, execute }]);
    const { token } = await issue();
    for (const failure of [
      new Error('hidden'), new McpError(500, 'hidden'), { status: 404, code: 'NOT_FOUND', message: 'hidden' },
      ...[
        { status: 500, code: 'INTERNAL' }, { status: 401, code: 'NO_ACCESS' }, { status: '404', code: 'NOT_FOUND' },
        { status: 400 }, { status: 400, code: 'invalid' }, { status: 400, code: '42P10' }, { code: '23505' },
        { status: 409, code: 'A' }, { status: 409, code: 'A'.repeat(65) },
      ].map(fields => Object.assign(new Error('hidden SQL'), fields)),
    ]) {
      execute.mockRejectedValueOnce(failure);
      expect(await rpc(token, call(read.name))).toStrictEqual({
        status: 500, body: { jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'Tool failed' } },
      });
      expect(logs().at(-1)).toMatchObject({ status: 'error', denied_reason: 'Tool failed' });
    }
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
      ['shell_blueprints_summary', 'read'], ['shell_feedback_list', 'read'], ['shell_feedback_get', 'read'],
      ['shell_feedback_create', 'controlled_write'],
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
  const dispatchDue = 'notificationsDispatchDue';
  const dispatcher = 'shell_notifications_dispatcher';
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
    expect(allow).toHaveBeenCalledWith('workbenchShell', ['delegationsList', create, revoke, list, remind, dispatchDue], 'loggedIn');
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

  it('restricts retry batches to POST with live authorized membership and strict limits', async () => {
    const { actions, context, session, roles } = await fixture();
    await expect(session(dispatchDue, {}, '')).rejects.toThrow('401');
    await expect(session(dispatchDue, {}, '2')).rejects.toThrow('403');
    await expect(session(dispatchDue, {}, '3', 'member')).rejects.toThrow('403');
    await expect(actions[dispatchDue]!(context(dispatchDue, 'GET', {}, '3', 'admin'), next)).rejects.toThrow('405');
    for (const input of [{ limit: 101 }, { limit: 0 }, { limit: 1.5 }, { limit: '1' }, { offset: 1 }]) {
      await expect(session(dispatchDue, input, '3', 'admin')).rejects.toThrow('400');
    }
    roles.set('3', ['root']);
    await expect(session(dispatchDue, {}, '3', 'admin')).rejects.toThrow('403');
    expect(await session(dispatchDue, { limit: 100 }, '3', 'root')).toMatchObject({ processed: 0 });
  });

  it('allows a dispatcher-only session to retry a due delivery and rechecks the grant on each POST', async () => {
    const { app, roles, actions, context, session } = await fixture();
    roles.set('2', [dispatcher]);
    const api = serverNotifications(app);
    const adapter = vi.fn(async () => {}).mockRejectedValueOnce(new Error('temporary'));
    api.registerChannelAdapter('im_card', adapter);
    vi.useFakeTimers({ toFake: ['Date'] });
    const failed = await api.send({ ...request, channel: 'im_card' });
    expect(failed).toMatchObject({ status: 'failed', retryCount: 1 });
    vi.advanceTimersByTime(30_000);

    const ctx = context(dispatchDue, 'POST', {}, '2', dispatcher);
    await actions[dispatchDue]!(ctx, next);
    expect(ctx).toMatchObject({ status: 200, body: { data: { processed: 1, sent: 1, failed: 0 } } });
    expect(adapter).toHaveBeenCalledTimes(2);
    expect(adapter).toHaveBeenLastCalledWith(expect.objectContaining({ id: failed.id }));

    roles.set('2', ['member']);
    await expect(session(dispatchDue, {}, '2', dispatcher)).rejects.toThrow(/^403$/);
  });

  it('dispatches a due delivery with a native dispatcher key and immediately honors revocation', async () => {
    const { app, roles, actions, context, sql } = await fixture();
    roles.set('2', [dispatcher]);
    const api = serverNotifications(app);
    const adapter = vi.fn(async () => {}).mockRejectedValueOnce(new Error('temporary'));
    api.registerChannelAdapter('im_card', adapter);
    vi.useFakeTimers({ toFake: ['Date'] });
    const failed = await api.send({ ...request, channel: 'im_card' });
    expect(failed).toMatchObject({ status: 'failed', retryCount: 1 });
    vi.advanceTimersByTime(30_000);

    const state = { currentUser: { id: 2 }, isApiKey: true, authTokenRole: dispatcher };
    const post = () => ({ ...context(dispatchDue, 'POST', { limit: 1 }), state });
    const ctx = post();
    await actions[dispatchDue]!(ctx, next);
    expect(ctx).toMatchObject({ status: 200, body: { data: { processed: 1, sent: 1, failed: 0 } } });
    expect(adapter).toHaveBeenCalledTimes(2);
    expect(adapter).toHaveBeenLastCalledWith(expect.objectContaining({ id: failed.id }));
    expect(sql.prepare('SELECT status FROM sw_notification_deliveries WHERE id=?').get(failed.id))
      .toEqual({ status: 'sent' });

    roles.set('2', ['admin']);
    await expect(actions[dispatchDue]!(post(), next)).rejects.toThrow(/^403$/);
  });

  it('restricts an authTokenRole-only key to dispatch while its dispatcher grant is live', async () => {
    const { roles, actions, context } = await fixture();
    roles.set('2', ['admin', dispatcher]);
    const state = { currentUser: { id: 2 }, authTokenRole: dispatcher };
    const post = () => ({ ...context(dispatchDue, 'POST', {}), state });
    const ctx = post();
    await actions[dispatchDue]!(ctx, next);
    expect(ctx).toMatchObject({ status: 200, body: { data: { processed: 0 } } });

    const overview = { ...context('adminPlatformOverview', 'GET'), state };
    await expect(actions.adminPlatformOverview!(overview, next)).rejects.toThrow(/^403$/);

    roles.set('2', ['admin']);
    await expect(actions[dispatchDue]!(post(), next)).rejects.toThrow(/^403$/);
  });

  it.each([
    { token: 'rd_member', grants: ['rd_member'] },
    { token: 'rd_member', grants: ['rd_member', dispatcher] },
    { token: dispatcher, grants: [] },
    { token: dispatcher, grants: ['rd_member'] },
    { token: 'admin', grants: ['admin', dispatcher] },
    { token: 'root', grants: ['root'] },
    { token: '__union__', grants: [dispatcher] },
    { token: undefined, grants: [dispatcher] },
  ])('rejects native token scope $token with grants $grants despite a dispatcher header', async ({ token, grants }) => {
    const { roles, actions, context } = await fixture();
    roles.set('2', grants);
    const ctx = context(dispatchDue, 'POST', {}, '2', dispatcher);
    await expect(actions[dispatchDue]!({
      ...ctx, headers: { 'x-role': dispatcher },
      state: { ...ctx.state, isApiKey: true, authTokenRole: token, currentRoles: [dispatcher] },
    }, next)).rejects.toThrow(/^403$/);
  });

  it('denies a native dispatcher key on every other shell action', async () => {
    const { roles, actions, context } = await fixture();
    roles.set('2', [dispatcher]);
    for (const [name, handler] of Object.entries(actions)) {
      if (name === dispatchDue) continue;
      for (const method of ['GET', 'POST']) {
        const ctx = context(name, method, {}, '2', dispatcher);
        const state = { ...ctx.state, isApiKey: true, authTokenRole: dispatcher };
        await expect(handler({ ...ctx, state }, next), method + ' ' + name).rejects.toThrow(/^403$/);
      }
    }
  });

  it.each(['root', 'admin'])('keeps dispatch available to a verified %s session', async role => {
    const { roles, actions, context } = await fixture();
    roles.set('3', [role]);
    const ctx = context(dispatchDue, 'POST', {}, '3', role);
    await actions[dispatchDue]!(ctx, next);
    expect(ctx).toMatchObject({ status: 200, body: { data: { processed: 0 } } });
  });

  it('does not grant the dispatcher administrative access or cross-user delegation reads', async () => {
    const { roles, session } = await fixture();
    roles.set('2', [dispatcher]);
    const call = (name: string, input = {}) => session(name, input, '2', dispatcher);
    await expect(call('adminListMembers')).rejects.toThrow(/^403$/);
    await expect(call('delegationsList', { userId: 1 })).rejects.toThrow(/^403$/);
    await expect(call('feedbackTriage', { id: '00000000-0000-4000-8000-000000000001', status: 'closed' }))
      .rejects.toThrow(/^403$/);
    await expect(call('securityGuardSummary')).rejects.toThrow(/^403$/);
  });

  it('retries a transient failure once when due and skips overlapping admin calls', async () => {
    const { app, session } = await fixture();
    const api = serverNotifications(app);
    const run = () => session(dispatchDue, {}, '3', 'admin');
    const card = { ...request, channel: 'im_card' };
    let overlap: unknown;
    const adapter = vi.fn(async () => {
      overlap = await run();
    }).mockRejectedValueOnce(new Error('temporary'));
    api.registerChannelAdapter('im_card', adapter);
    vi.useFakeTimers({ toFake: ['Date'] });
    const failed = await api.send(card);
    expect(failed).toMatchObject({ status: 'failed', retryCount: 1 });
    const empty = { processed: 0, sent: 0, failed: 0, suppressed: 0, oldestDueAgeSeconds: 0 };
    vi.advanceTimersByTime(29_999);
    expect(await run()).toEqual(empty);
    vi.advanceTimersByTime(7_501);
    expect(await run()).toEqual({ ...empty, processed: 1, sent: 1, oldestDueAgeSeconds: 7 });
    expect(overlap).toEqual({ skipped: true, reason: 'already_running', processed: 0 });
    expect(await api.send(card)).toEqual({ ...failed, status: 'sent' });
    expect(await run()).toEqual(empty);
    expect(adapter).toHaveBeenCalledTimes(2);
    expect(adapter).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: failed.id, dedupeKey: card.dedupeKey }));
  });

  it('bounds the default batch, reports failures without adapter details and releases the lock on errors', async () => {
    const { app, session, sequelize } = await fixture();
    const api = serverNotifications(app);
    api.registerChannelAdapter('im_card', async () => { throw new Error('temporary'); });
    vi.useFakeTimers({ toFake: ['Date'] });
    for (let i = 0; i < 22; i++) {
      await api.send({ ...request, channel: 'im_card', dedupeKey: 'retry-' + i });
    }
    vi.advanceTimersByTime(30_000);
    const run = (input = {}) => session(dispatchDue, input, '3', 'admin');
    vi.spyOn(sequelize, 'query').mockRejectedValueOnce(new Error('scan failed'));
    await expect(run()).rejects.toThrow('500');
    const summary = { processed: 20, sent: 0, failed: 20, suppressed: 0, oldestDueAgeSeconds: 0 };
    expect(await run({ limit: 1 })).toEqual({ ...summary, processed: 1, failed: 1 });
    expect(await run()).toEqual(summary);
    expect(await run()).toEqual({ ...summary, processed: 1, failed: 1 });
    expect(await run()).toMatchObject({ processed: 0 });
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
