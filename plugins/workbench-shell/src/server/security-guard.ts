import { createHash } from 'node:crypto';
import { z } from 'zod';
import { userId } from '../shared/notifications';
import { guardRequest, guardResource, type GuardActor, type GuardResource, type WatermarkPayload } from '../shared/security-guard';
import { securityGuardBindings, serverMcpRegistry, type ShellSessionContext } from '../shared/server-registry';
import { privileged } from './admin-members';
import type { Handler, HostApp } from './index';
import { MCP_DOMAIN_COVERAGE_MANIFEST } from './mcp-coverage';
import { safeError } from './mcp-gateway';
import { createMcpKeys, McpError, type McpDatabase } from './mcp-keys';
import { guardStore } from './security-guard-store';

export function buildWatermarkPayload(actor: GuardActor, resource: GuardResource, now = new Date()): WatermarkPayload {
  const { domain, resourceType, resourceId } = guardResource.parse(resource);
  const timestamp = now.toISOString();
  const digest = createHash('sha256')
    .update(JSON.stringify([userId.parse(actor.userId), domain, resourceType, resourceId, timestamp])).digest('hex');
  return { text: `Trace ${digest.slice(0, 24)} · ${timestamp}`, watermark_digest: digest };
}

export class SecurityGuardError extends Error {
  constructor(readonly status: 401 | 403 | 429, readonly reason_code: string) {
    super(reason_code);
  }
}

const empty = z.object({}).strict();
const admin = (actor: GuardActor) => actor.roles.some(privileged);

export function registerSecurityGuard(app: HostApp, db: McpDatabase) {
  const bindings = securityGuardBindings(app);
  const store = guardStore(db);
  const identity = createMcpKeys(db).identity;

  async function sessionActor(ctx: ShellSessionContext): Promise<GuardActor> {
    const state = ctx.state;
    const id = userId.safeParse(state?.currentUser?.id);
    if (!state || !id.success) throw new McpError(401, 'Sign in to continue');
    const { userId: verified, roles } = await identity(id.data, state);
    return Object.freeze({ userId: verified, roles });
  }

  bindings.service = {
    buildWatermarkPayload,
    async evaluateResourceAccess(ctx, input) {
      const parsed = guardRequest.safeParse(input);
      let actor: GuardActor;
      try {
        actor = await sessionActor(ctx);
      } catch (error) {
        if (!(error instanceof McpError) || (error.status !== 401 && error.status !== 403)) throw error;
        const reason = error.status === 401 ? 'AUTHENTICATION_REQUIRED' : 'VERIFIED_ROLE_REQUIRED';
        if (parsed.success) await store.deny(parsed.data, null, reason);
        throw new SecurityGuardError(error.status, reason);
      }
      if (!parsed.success) throw new McpError(400, 'Invalid guard request');
      const request = Object.freeze(parsed.data);
      const options = bindings.options.get(request.domain) ?? {};
      const deny = async (reason: string): Promise<never> => {
        await store.deny(request, actor, reason);
        throw new SecurityGuardError(403, reason);
      };
      if (request.requireSignedOff && request.signOffStatus !== 'approved' &&
          !actor.roles.some(role => options.exemptRoles?.includes(role))) return deny('SIGN_OFF_REQUIRED');

      const hook = bindings.policies.get(request.domain);
      if (hook) {
        let allowed;
        try {
          allowed = await hook(actor, request);
        } catch {
          return deny('POLICY_ERROR');
        }
        if (allowed !== true) return deny('POLICY_DENIED');
      }
      const watermark = await store.record(request, actor, options, now => buildWatermarkPayload(actor, request, now));
      if (!watermark) throw new SecurityGuardError(429, 'EXPORT_RATE_LIMITED');
      return { decision: 'allow', watermark };
    },
  };

  async function summary(input: unknown) {
    empty.parse(input);
    return store.summary();
  }
  serverMcpRegistry(app).register({
    domainId: 'shell', namespacePrefixes: ['shell_security_guard_'], canAccess: admin,
    tools: [{
      name: MCP_DOMAIN_COVERAGE_MANIFEST.domains.securityGuard[0], tier: 'read',
      description: 'Summarize access decisions, blocked requests by domain and rate limits in the last 24 hours',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute: async (input, { actor }) => {
        if (!admin(actor)) throw new McpError(403, 'Administrator role required');
        return summary(input);
      },
    }],
  });

  const read = (run: (input: unknown) => Promise<unknown>): Handler => async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    ctx.withoutDataWrapping = true;
    try {
      const actor = await sessionActor(ctx);
      if (!admin(actor)) throw new McpError(403, 'Administrator role required');
      if (ctx.request.method !== 'GET') throw new McpError(405, 'Method not allowed');
      ctx.body = { data: await run(ctx.query ?? {}) };
    } catch (error) {
      const failure = safeError(error);
      return ctx.throw(failure.status, failure.message);
    }
    return next();
  };
  const actions = { securityGuardEventsList: read(store.list), securityGuardSummary: read(summary) };
  app.acl.allow('workbenchShell', Object.keys(actions), 'loggedIn');
  return actions;
}
