import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { studioOrigin } from '../shared/validation-lite';
import { id } from './admin-members';
import type { Handler, HostApp } from './index';
import type { McpDatabase } from './mcp-keys';
import { activeRoleScope, resolveGrantedRoles, type RoleState } from './roles';

const ticketSeconds = 60;
const sessionSeconds = 8 * 60 * 60;
const token = z.string().regex(/^[a-f0-9]{64}$/);
const artifact = z.string().max(128).regex(/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/).refine(value => !value.includes('..'));
const ticketInput = z.object({ artifactId: artifact.nullish() }).strict();
const exchangeInput = z.object({ ticket: token, studioOrigin: z.string() }).strict();
const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
export const internalStudioActions = ['studioExchange', 'studioAuthorize'];

interface Grant {
  userId: string;
  role: string;
  displayName: string;
  artifactId: string | null;
  studioOrigin: string;
  expiresAt: number;
}

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

function safeUri(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('/')) return false;
  let uri = value;
  for (let depth = 0; depth < 4; depth++) {
    if (uri.startsWith('//') || /[\\\x00-\x1f\x7f]/.test(uri) || uri.split('?', 1)[0]!.includes('..')) return false;
    if (!/%[a-f\d]{2}/i.test(uri)) return true;
    try {
      uri = decodeURIComponent(uri);
    } catch {
      return false;
    }
  }
  return false;
}

// Some installations also track employment in the optional directory used by the drift audit.
async function directoryActive(db: McpDatabase, userId: string) {
  const sql = db.sequelize;
  const [table] = await sql.query(sql.getDialect() === 'postgres'
    ? "SELECT to_regclass('rd_org_directory_members') AS present"
    : "SELECT name AS present FROM sqlite_master WHERE type='table' AND name='rd_org_directory_members'",
  { type: 'SELECT', bind: [] });
  if (!table?.present) return true;
  const rows = await sql.query('SELECT active FROM rd_org_directory_members WHERE linked_user_id=$1',
    { type: 'SELECT', bind: [userId] });
  return rows.every(row => row.active === true || row.active === 1);
}

const activeFlags = ['isActive', 'is_active', 'active', 'enabled'];
const denyFlags = ['disabled', 'locked', 'banned', 'blocked'];
const inactive = new Set(['disabled', 'locked', 'inactive', 'departed', 'terminated', 'resigned', 'left', 'banned', 'blocked', 'suspended']);

async function liveActor(db: McpDatabase, userId: string, state: RoleState) {
  const { activeRole, activeRoles, isApiKey } = activeRoleScope(state);
  if (isApiKey) return null;
  const model = db.getCollection('users').model as { rawAttributes?: Record<string, unknown> };
  const optional = ['status', ...activeFlags, ...denyFlags].filter(field => model.rawAttributes?.[field]);
  const [user, grants, employed] = await Promise.all([
    db.getRepository('users').findOne({ filterByTk: userId, fields: ['id', 'nickname', ...optional], raw: true }),
    db.getRepository('rolesUsers').find({ filter: { userId }, fields: ['roleName'], raw: true }),
    directoryActive(db, userId),
  ]);
  if (!user || String(user.id) !== userId || !employed) return null;
  const flags = user as Record<string, unknown>;
  if (inactive.has(String(flags.status).trim().toLowerCase()) ||
    denyFlags.some(key => flags[key] === true || flags[key] === 1) ||
    activeFlags.some(key => flags[key] === false || flags[key] === 0)) return null;
  const assigned = grants.map(grant => grant.roleName).filter(name =>
    /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,127}$/.test(name) && !/^(guest|anonymous|__union__)$/i.test(name));
  const [role] = resolveGrantedRoles(activeRole, activeRoles, assigned);
  if (!role) return null;
  return { userId, role, displayName: user.nickname || 'User ' + userId };
}

export function registerDesignStudio(app: HostApp, db: McpDatabase, env: NodeJS.ProcessEnv = process.env) {
  const secret = env.WB_DESIGN_STUDIO_INTERNAL_SECRET;
  const expected = secret?.trim() ? digest(secret) : null;
  const origin = expected && studioOrigin(env.WB_DESIGN_STUDIO_ORIGIN, env.NODE_ENV === 'development' || env.NODE_ENV === 'test');
  const allowed = new Set(env.WB_DESIGN_STUDIO_ARTIFACTS?.split(',').map(item => item.trim()).filter(Boolean));
  const permits = (value: string) => !allowed.size || allowed.has(value);
  const tickets = new Map<string, Grant>();
  const sessions = new Map<string, Grant>();
  let cleanup: NodeJS.Timeout | undefined;

  function issue(store: Map<string, Grant>, grant: Omit<Grant, 'expiresAt'>, seconds: number) {
    const key = randomBytes(32).toString('hex');
    store.set(key, { ...grant, expiresAt: Date.now() + seconds * 1000 });
    if (!cleanup) {
      cleanup = setInterval(() => {
        const now = Date.now();
        for (const entries of [tickets, sessions]) {
          // Each map has a fixed TTL and insertion order is expiry order.
          for (const [key, entry] of entries) {
            if (entry.expiresAt > now) break;
            entries.delete(key);
          }
        }
        if (!tickets.size && !sessions.size) {
          clearInterval(cleanup);
          cleanup = undefined;
        }
      }, ticketSeconds * 1000);
      cleanup.unref();
    }
    return key;
  }

  const action = (method: 'POST' | 'GET', internal: boolean, run: (
    ctx: Parameters<Handler>[0], origin: string,
  ) => Promise<void>): Handler => async (ctx, next) => {
    ctx.withoutDataWrapping = true;
    ctx.set('Cache-Control', 'no-store');
    if (!origin || !expected) {
      ctx.body = { code: 'STUDIO_DISABLED' };
      ctx.status = 503;
      return;
    }
    if (internal) {
      const header = ctx.headers?.['x-studio-internal-secret'];
      if (typeof header !== 'string' || !timingSafeEqual(digest(header), expected)) return ctx.throw(403, 'Forbidden');
    }
    if (ctx.request.method !== method) return ctx.throw(405, 'Method not allowed');
    await run(ctx, origin);
    return next();
  };

  const studioTicket = action('POST', false, async (ctx, studioOrigin) => {
    const state = ctx.state;
    const userId = id.safeParse(state?.currentUser?.id);
    if (!state || !userId.success) return ctx.throw(401, 'Sign in to continue');
    const input = ticketInput.safeParse(ctx.request.body ?? ctx.action?.params?.values ?? {});
    if (!input.success) return ctx.throw(400, 'Invalid artifact');
    const artifactId = input.data.artifactId ?? null;
    if (artifactId && !permits(artifactId)) return ctx.throw(403, 'Forbidden');
    const actor = await liveActor(db, userId.data, state);
    if (!actor) return ctx.throw(403, 'Forbidden');
    const ticket = issue(tickets, { ...actor, artifactId, studioOrigin }, ticketSeconds);
    ctx.body = { ticket, exchangeUrl: studioOrigin + '/session/exchange', studioOrigin, expiresIn: ticketSeconds, artifactId };
    ctx.status = 200;
  });

  const studioExchange = action('POST', true, async ctx => {
    const input = exchangeInput.safeParse(ctx.request.body ?? ctx.action?.params?.values);
    if (!input.success) return ctx.throw(401, 'Invalid ticket');
    const { ticket, studioOrigin } = input.data;
    // No await between lookup and deletion, including on origin mismatch.
    const grant = tickets.get(ticket);
    tickets.delete(ticket);
    if (!grant || grant.expiresAt <= Date.now() || grant.studioOrigin !== studioOrigin) return ctx.throw(401, 'Invalid ticket');
    const sessionId = issue(sessions, grant, sessionSeconds);
    const { userId, role, displayName, artifactId } = grant;
    ctx.body = { sessionId, userId, role, displayName, artifactId, expiresIn: sessionSeconds };
    ctx.status = 200;
  });

  const studioAuthorize = action('GET', true, async ctx => {
    const headers = ctx.headers!;
    const session = token.safeParse(headers['x-studio-session']);
    const grant = session.success && sessions.get(session.data);
    if (!grant || grant.expiresAt <= Date.now()) return ctx.throw(401, 'Invalid session');
    const method = headers['x-original-method'];
    const target = headers['x-studio-artifact'];
    if (typeof method !== 'string' || !methods.has(method) || !safeUri(headers['x-original-uri']) ||
      (target !== undefined && (typeof target !== 'string' || !artifact.safeParse(target).success ||
        !permits(target) || (grant.artifactId !== null && grant.artifactId !== target)))) return ctx.throw(403, 'Forbidden');
    const actor = await liveActor(db, grant.userId, { currentRole: grant.role });
    if (!actor) return ctx.throw(403, 'Forbidden');
    ctx.set('X-Studio-User-Id', actor.userId);
    ctx.set('X-Studio-Role', actor.role);
    ctx.set('X-Studio-Display-Name', encodeURIComponent(actor.displayName));
    ctx.status = 204;
  });

  app.acl.allow('workbenchShell', ['studioTicket'], 'loggedIn');
  app.acl.allow('workbenchShell', internalStudioActions, 'public');
  return { bootstrap: { enabled: origin !== null, origin }, actions: { studioTicket, studioExchange, studioAuthorize } };
}
