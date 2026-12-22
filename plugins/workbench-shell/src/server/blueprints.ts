import { z } from 'zod';
import { workbenchIdPattern } from '../shared/registration';
import { serverBlueprintRegistry, serverMcpRegistry } from '../shared/server-registry';
import type { Handler, HostApp } from './index';
import { readBlueprintAsset, withBenchmarkOverlay } from './blueprint-assets';
import { MCP_DOMAIN_COVERAGE_MANIFEST } from './mcp-coverage';
import { safeError } from './mcp-gateway';
import { createMcpKeys, McpError, type McpDatabase } from './mcp-keys';

const id = z.string().regex(workbenchIdPattern);
const detail = z.object({ id }).strict();
const filter = z.object({ workbenchId: id.optional() }).strict();
const empty = z.object({}).strict();

type ResolveBlueprintIds = (roles: readonly string[], registered: ReadonlySet<string>) => ReadonlySet<string>;

export function registerBlueprints(app: HostApp, db: McpDatabase, resolveIds: ResolveBlueprintIds) {
  const registry = serverBlueprintRegistry(app);
  const { identity } = createMcpKeys(db);
  function accessFor(roles: readonly string[]) {
    const summaries = registry.listSummaries();
    const registered = new Set(summaries.map(item => item.id));
    const visible = resolveIds(roles, registered);
    return {
      list: () => summaries.filter(item => visible.has(item.id)),
      requireAccess(workbench: string) {
        if (!registered.has(workbench)) throw new McpError(404, 'Blueprint not found');
        if (!visible.has(workbench)) throw new McpError(403, 'Access denied');
      },
    };
  }
  const read = (run: (
    query: unknown, ctx: Parameters<Handler>[0], access: ReturnType<typeof accessFor>,
  ) => void | Promise<void>): Handler => async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    ctx.withoutDataWrapping = true;
    const state = ctx.state;
    if (state?.currentUser?.id == null) return ctx.throw(401, 'Sign in to continue');
    try {
      const actor = await identity(String(state.currentUser.id), state);
      if (ctx.request.method !== 'GET') throw new McpError(405, 'Method not allowed');
      await run(ctx.query ?? {}, ctx, accessFor(actor.roles));
    } catch (error) {
      const failure = safeError(error);
      return ctx.throw(failure.status, failure.message);
    }
    return next();
  };
  const actions = {
    blueprintsList: read((query, ctx, access) => {
      empty.parse(query);
      ctx.body = { data: access.list() };
    }),
    blueprintGet: read(async (query, ctx, access) => {
      const { id } = detail.parse(query);
      access.requireAccess(id);
      const spec = registry.get(id);
      if (!spec) throw new McpError(404, 'Blueprint not found');
      ctx.body = { data: await withBenchmarkOverlay(spec) };
    }),
    blueprintAsset: read(async (query, ctx, access) => {
      const { mime, buffer } = await readBlueprintAsset(query, access.requireAccess);
      ctx.status = 200;
      ctx.type = mime;
      ctx.set('Cache-Control', 'private, max-age=3600');
      ctx.set('Vary', 'Authorization, Cookie, X-Role');
      ctx.set('X-Content-Type-Options', 'nosniff');
      ctx.body = buffer;
    }),
  };
  app.acl.allow('workbenchShell', Object.keys(actions), 'loggedIn');
  serverMcpRegistry(app).register({
    domainId: 'shell', namespacePrefixes: ['shell_blueprints_'],
    canAccess: actor => actor.roles.some(role => !/^(guest|anonymous|__union__)$/i.test(role)),
    tools: [{
      name: MCP_DOMAIN_COVERAGE_MANIFEST.domains.blueprints[0], tier: 'read',
      legacyAliases: ['shell_blueprints_list'],
      description: 'List blueprint summaries or get one workbench summary including its needsEvidenceCount.',
      inputSchema: {
        type: 'object', properties: { workbenchId: { type: 'string', pattern: workbenchIdPattern.source } },
        additionalProperties: false,
      },
      execute: async (input, { actor }) => {
        const { workbenchId } = filter.parse(input);
        const summaries = accessFor(actor.roles).list();
        return workbenchId ? summaries.find(item => item.id === workbenchId) ?? null : summaries;
      },
    }],
  });
  return actions;
}
