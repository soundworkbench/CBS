import { z } from 'zod';
import { deliveryStatus, domain, eventType, userId } from '../shared/notifications';
import { notificationBindings, serverNotifications, serverMcpRegistry, type McpToolActor } from '../shared/server-registry';
import { page, privileged } from './admin-members';
import type { Handler, HostApp } from './index';
import { MCP_DOMAIN_COVERAGE_MANIFEST } from './mcp-coverage';
import { safeError } from './mcp-gateway';
import type { McpDatabase } from './mcp-keys';
import { feishuAdapter } from './notification-feishu';
import { deliveryService } from './notification-delivery';
import { defineNotifications, denied, iso, json, notificationStore } from './notification-store';
import { activeRoleScope, type RoleState } from './roles';

export { resolveEffectiveApprover, serverNotifications } from '../shared/notifications';

// Host provisioning: create this non-default role only if absent, with no
// configuration or menu grants. Bind it to the dispatch account and issue a
// native key scoped to this role. Install/upgrade never change host memberships.
export const dispatcherRole = 'shell_notifications_dispatcher';

const delegationFilter = page.extend({ userId: userId.optional() }).strict();
const dispatchInput = z.object({ limit: z.number().int().min(1).max(100).default(20) }).strict().default({});
const deliveryFilter = delegationFilter.extend({
  domain: domain.optional(), eventType: eventType.optional(), status: deliveryStatus.optional(),
});
const pagination = {
  limit: { type: 'integer', minimum: 1, maximum: 200 },
  offset: { type: 'integer', minimum: 0, maximum: 1000000 },
};

export function registerNotifications(app: HostApp, db: McpDatabase) {
  defineNotifications(db);
  const store = notificationStore(db);
  const { remind, dispatchDue } = deliveryService(app, db, store);
  const { channels } = notificationBindings(app);
  if (!channels.has('feishu')) channels.set('feishu', feishuAdapter(serverNotifications(app), store.dispatchAudits));

  async function authorizeDispatch(id: string, state: RoleState) {
    if (state.isApiKey === true) {
      const { activeRole } = activeRoleScope(state);
      if (activeRole !== dispatcherRole) throw denied();
      // Recheck the user and live grants without inheriting any other owner privileges.
      const { roles } = await store.identity(id);
      if (!roles.includes(activeRole)) throw denied();
      return;
    }
    const { roles } = await store.identity(id, state);
    if (!roles.some(privileged) && !roles.includes(dispatcherRole)) throw denied();
  }

  async function delegations(actor: McpToolActor, input: unknown, mcp = false) {
    const { userId = actor.userId, limit, offset } = delegationFilter.parse(input);
    if (userId !== actor.userId && (mcp || !actor.roles.some(privileged))) throw denied();
    const rows = await store.query(`SELECT * FROM sw_approval_delegations
      WHERE delegator_user_id=$1 OR delegate_user_id=$1 ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3`,
    [userId, limit + 1, offset]);
    const now = new Date().toISOString();
    const items = rows.slice(0, limit).map(row => ({
      id: row.id, delegatorUserId: row.delegator_user_id, delegateUserId: row.delegate_user_id,
      domains: json(row.domains), startsAt: iso(row.starts_at), endsAt: iso(row.ends_at),
      status: row.status === 'active' && iso(row.ends_at) <= now ? 'expired' : row.status,
      createdAt: iso(row.created_at), revokedAt: row.revoked_at && iso(row.revoked_at),
      ...mcp ? {} : { reason: row.reason },
    }));
    return { items, hasMore: rows.length > limit };
  }

  async function deliveries(actor: McpToolActor, input: unknown, mcp = false) {
    const { userId, limit, offset, domain, eventType, status } = deliveryFilter.parse(input);
    if (userId && userId !== actor.userId) throw denied();
    const bind: unknown[] = [actor.userId];
    const filters = ['effective_recipient_user_id=$1'];
    for (const [column, value] of Object.entries({ domain, event_type: eventType, status })) {
      if (value) filters.push(column + '=$' + bind.push(value));
    }
    const rows = await store.query(`SELECT * FROM sw_notification_deliveries WHERE ${filters.join(' AND ')}
      ORDER BY created_at DESC,id DESC LIMIT ${limit + 1} OFFSET ${offset}`, bind);
    const items = rows.slice(0, limit).map(row => ({
      id: row.id, channel: row.channel, domain: row.domain, eventType: row.event_type, objectId: row.object_id,
      recipientUserId: row.recipient_user_id, effectiveRecipientUserId: row.effective_recipient_user_id,
      title: row.title, summary: row.summary, status: row.status, decision: row.decision,
      retryCount: row.retry_count, createdAt: iso(row.created_at), sentAt: row.sent_at && iso(row.sent_at),
      ...mcp ? {} : { actionUrl: row.action_url, payload: json(row.payload_json), errorMessage: row.error_message },
    }));
    return { items, hasMore: rows.length > limit };
  }

  const { domains } = MCP_DOMAIN_COVERAGE_MANIFEST;
  serverMcpRegistry(app).register({
    domainId: 'shell', namespacePrefixes: ['shell_delegations_', 'shell_notifications_'],
    canAccess: actor => actor.roles.length > 0,
    tools: [{
      name: domains.delegations[0], tier: 'read', description: 'List my incoming and outgoing approval delegations',
      inputSchema: { type: 'object', additionalProperties: false, properties: pagination },
      execute: (input, { actor }) => delegations(actor, input, true),
    }, {
      name: domains.notifications[0], tier: 'read', description: 'List notifications delivered to me',
      inputSchema: { type: 'object', additionalProperties: false, properties: {
        ...pagination, domain: { type: 'string' }, eventType: { enum: eventType.options }, status: { enum: deliveryStatus.options },
      } },
      execute: (input, { actor }) => deliveries(actor, input, true),
    }],
  });

  const action = (name: string, write: boolean): Handler => async (ctx, next) => {
    ctx.set('Cache-Control', 'no-store');
    ctx.withoutDataWrapping = true;
    const state = ctx.state;
    const id = userId.safeParse(state?.currentUser?.id);
    if (!state || !id.success) return ctx.throw(401, 'Sign in to continue');
    if (ctx.request.method !== (write ? 'POST' : 'GET')) return ctx.throw(405, 'Method not allowed');
    const run = async () => {
      if (!write) {
        const actor = await store.identity(id.data, state);
        return name === 'delegationsList' ? delegations(actor, ctx.query ?? {}) : deliveries(actor, ctx.query ?? {});
      }
      const input = ctx.action?.params?.values ?? ctx.request.body;
      if (name === 'notificationsRemind') return remind(ctx, input);
      if (name === 'notificationsDispatchDue') {
        await authorizeDispatch(id.data, state);
        const { limit } = dispatchInput.parse(input);
        const batch = await dispatchDue(limit);
        ctx.status = 200;
        return batch?.summary ?? { skipped: true, reason: 'already_running', processed: 0 };
      }
      return db.sequelize.transaction(async tx => {
        const actor = await store.identity(id.data, state, tx);
        return name === 'delegationsCreate' ? store.create(actor, input, tx) : store.cancel(actor, input, tx);
      });
    };
    try {
      ctx.body = { data: await run() };
    } catch (error) {
      const failure = safeError(error);
      return ctx.throw(failure.status, failure.message);
    }
    return next();
  };
  const actions = {
    delegationsList: action('delegationsList', false), delegationsCreate: action('delegationsCreate', true),
    delegationsRevoke: action('delegationsRevoke', true), notificationsList: action('notificationsList', false),
    notificationsRemind: action('notificationsRemind', true),
    notificationsDispatchDue: action('notificationsDispatchDue', true),
  };
  app.acl.allow('workbenchShell', Object.keys(actions), 'loggedIn');
  return actions;
}
