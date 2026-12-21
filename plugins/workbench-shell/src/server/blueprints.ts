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

export function registerBlueprints(app: HostApp, db: McpDatabase) {
  const registry = serverBlueprintRegistry(app);
  const { identity } = createMcpKeys(db);
  const read = (run: (query: unknown, ctx: Parameters<Handler>[0]) => void | Promise<void>): Handler => async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    ctx.withoutDataWrapping = true;
    const state = ctx.state;
    if (state?.currentUser?.id == null) return ctx.throw(401, 'Sign in to continue');
    try {
      await identity(String(state.currentUser.id), state);
      if (ctx.request.method !== 'GET') throw new McpError(405, 'Method not allowed');
      await run(ctx.query ?? {}, ctx);
    } catch (error) {
      const failure = safeError(error);
      return ctx.throw(failure.status, failure.message);
    }
    return next();
  };
  const actions = {
    blueprintsList: read((query, ctx) => {
      empty.parse(query);
      ctx.body = { data: registry.listSummaries() };
    }),
    blueprintGet: read(async (query, ctx) => {
      const spec = registry.get(detail.parse(query).id);
      if (!spec) throw new McpError(404, 'Blueprint not found');
      ctx.body = { data: await withBenchmarkOverlay(spec) };
    }),
    blueprintAsset: read(async (query, ctx) => {
      const { mime, buffer } = await readBlueprintAsset(query);
      ctx.status = 200;
      ctx.type = mime;
      ctx.set('Cache-Control', 'private, max-age=3600');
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
      description: 'List blueprint summaries or get one workbench summary including its needsEvidenceCount.',
      inputSchema: {
        type: 'object', properties: { workbenchId: { type: 'string', pattern: workbenchIdPattern.source } },
        additionalProperties: false,
      },
      execute: async input => {
        const { workbenchId } = filter.parse(input);
        const summaries = registry.listSummaries();
        return workbenchId ? summaries.find(item => item.id === workbenchId) ?? null : summaries;
      },
    }],
  });
  return actions;
}
