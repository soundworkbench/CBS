import { serverMcpRegistry } from '../shared/mcp-registry';
import type { Handler, HostApp } from './index';
import { catalog, createMcpGateway, safeError } from './mcp-gateway';
import { appendAudit, createMcpKeys, McpError, registerMcpCollections, startAudit, type McpDatabase } from './mcp-keys';

export function registerMcp(app: HostApp, db: McpDatabase) {
  registerMcpCollections(db);
  const registry = serverMcpRegistry(app);
  const keys = createMcpKeys(db);
  const gateway = createMcpGateway(db, registry);

  // Only the MCP endpoint owns this bearer. Keep it out of the host JWT authenticator.
  const headers = new WeakMap<object, unknown>();
  app.resourceManager.use(async (ctx, next) => {
    if (ctx.action?.resourceName === 'workbenchShell' && ctx.action.actionName === 'mcp' && ctx.headers) {
      headers.set(ctx, ctx.headers.authorization);
      delete ctx.headers.authorization;
    }
    return next();
  }, { tag: 'workbench-shell-mcp', before: 'auth' });

  const mcp: Handler = async (ctx, next) => {
    ctx.withoutDataWrapping = true;
    ctx.set('Cache-Control', 'no-store');
    const header = headers.get(ctx) ?? ctx.headers?.authorization;
    headers.delete(ctx);
    const { method, body } = ctx.request;
    const response = await gateway(header, method === 'POST' ? body ?? ctx.action?.params?.values : body, method);
    if (response.status === 405) ctx.set('Allow', 'POST, GET, DELETE');
    if (method === 'GET' && response.status === 200) ctx.set('Content-Type', 'text/event-stream');
    ctx.body = response.body;
    ctx.status = response.status;
    return next();
  };

  type SessionAction = 'mcpListKeys' | 'mcpCreateKey' | 'mcpRevokeKey' | 'mcpListAudit' | 'mcpCatalog';
  const session = (name: SessionAction): Handler => async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    ctx.withoutDataWrapping = true;
    const write = name === 'mcpCreateKey' || name === 'mcpRevokeKey';
    const audit = startAudit(name, write ? 'write' : 'read');
    const state = ctx.state;
    const userId = state?.currentUser?.id;
    if (!state || userId == null) return ctx.throw(401, 'Sign in to continue');
    try {
      if (ctx.request.method !== (write ? 'POST' : 'GET')) throw new McpError(405, 'Method not allowed');
      const run = async (tx?: object) => {
        const actor = await keys.identity(String(userId), state, tx, name === 'mcpCatalog' ? 'catalog' : 'business');
        audit.userId = actor.userId;
        const input = ctx.action?.params?.values ?? ctx.request.body;
        switch (name) {
          case 'mcpCreateKey': return keys.create(actor, input, audit, tx!);
          case 'mcpRevokeKey': return keys.revoke(actor, input, audit, tx!);
          case 'mcpListKeys': return keys.list(actor, ctx.query ?? {});
          case 'mcpListAudit': return keys.listAudit(actor, ctx.query ?? {});
          case 'mcpCatalog': return catalog(registry, actor);
        }
      };
      const audited = async (tx?: object) => {
        const result = await run(tx);
        await appendAudit(db, audit, undefined, tx);
        return result;
      };
      ctx.body = { data: write ? await db.sequelize.transaction(audited) : await audited() };
    } catch (error) {
      const failure = safeError(error);
      await appendAudit(db, audit, failure);
      return ctx.throw(failure.status, failure.message);
    }
    return next();
  };

  const loggedIn = {
    mcpListKeys: session('mcpListKeys'), mcpCreateKey: session('mcpCreateKey'), mcpRevokeKey: session('mcpRevokeKey'),
    mcpListAudit: session('mcpListAudit'), mcpCatalog: session('mcpCatalog'),
  };
  app.acl.allow('workbenchShell', ['mcp'], 'public');
  app.acl.allow('workbenchShell', Object.keys(loggedIn), 'loggedIn');
  return { mcp, ...loggedIn };
}
