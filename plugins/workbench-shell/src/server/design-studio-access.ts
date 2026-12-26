import { DESIGN_SYSTEM_VIEWER } from '../shared/design-system';
import { allowlistTable } from './admin-allowlist';
import { id } from './admin-members';
import type { Handler, HostApp } from './index';
import type { McpDatabase } from './mcp-keys';

type Context = Parameters<Handler>[0];
type JwtPayload = { userId?: unknown; jti?: unknown };
type BlacklistLookup = (value: string) => boolean | Promise<boolean>;
interface Blacklist {
  has?: BlacklistLookup;
  isBlacklisted?: BlacklistLookup;
  isInBlacklist?: BlacklistLookup;
  contains?: BlacklistLookup;
  exists?: BlacklistLookup;
  check?: BlacklistLookup;
}
export interface StudioJwt {
  verify?(token: string): JwtPayload | Promise<JwtPayload>;
  decode?(token: string): JwtPayload | Promise<JwtPayload>;
  blacklist?: Blacklist;
  blacklistService?: Blacklist;
}

async function verifyJwt(jwt: StudioJwt, token: string) {
  // NocoBase's JwtService.decode verifies the signature using instance state.
  const verifier = typeof jwt.verify === 'function' ? jwt.verify : jwt.decode;
  if (typeof verifier !== 'function') return;
  const payload = await verifier.call(jwt, token);
  return { userId: id.safeParse(payload?.userId).data, jti: payload?.jti };
}

async function checkBlacklists(jwt: StudioJwt, value: string) {
  let hasLookup = false;
  for (const store of [jwt.blacklist, jwt.blacklistService]) {
    if (!store) continue;
    const lookup = [store.has, store.isBlacklisted, store.isInBlacklist, store.contains, store.exists, store.check]
      .find(method => typeof method === 'function');
    if (!lookup) continue;
    hasLookup = true;
    if (await lookup.call(store, value)) return { blocked: true, hasLookup };
  }
  return { blocked: false, hasLookup };
}

export function cbsToken(ctx: Context) {
  const authorization = ctx.headers?.authorization ?? ctx.headers?.Authorization;
  if (typeof authorization === 'string') {
    const bearer = /^Bearer[ \t]+([^\s,]+)$/i.exec(authorization.trim());
    if (bearer) return bearer[1];
  }
  const cookie = ctx.cookies?.get('nocobase_token');
  if (cookie) return cookie;
  const raw = ctx.headers?.cookie ?? ctx.headers?.Cookie;
  return typeof raw === 'string' ? /(?:^|;)\s*nocobase_token=([^;\s]+)/.exec(raw)?.[1] : undefined;
}

async function signOutUser(app: HostApp, ctx: Context) {
  const current = id.safeParse(ctx.state?.currentUser?.id).data;
  if (current) return current;
  try {
    const user = await ctx.auth?.check?.();
    const checked = id.safeParse(user?.id ?? ctx.state?.currentUser?.id).data;
    if (checked) return checked;
  } catch {
    // Public sign-out can run before the host authenticator is ready.
  }
  try {
    const token = cbsToken(ctx);
    const jwt = app.authManager?.jwt;
    if (token && jwt) return (await verifyJwt(jwt, token))?.userId;
  } catch {
    // Let the host handle invalid credentials without exposing token details.
  }
}

export function studioSignOut(app: HostApp, revoke: (userId: string) => void): Handler {
  const handled = new WeakSet<Context>();
  return async (ctx, next) => {
    const method = ctx.method ?? ctx.request.method;
    if ((method !== 'POST' && method !== 'GET') || handled.has(ctx)) return next();
    const userId = await signOutUser(app, ctx);
    // Leave the resource hook available if only the auth middleware can identify the user.
    if (userId) handled.add(ctx);
    const result = await next();
    if (ctx.status === undefined || (ctx.status >= 200 && ctx.status < 300)) {
      const resolved = userId ?? (!handled.has(ctx) && id.safeParse(ctx.state?.currentUser?.id).data);
      if (resolved) {
        handled.add(ctx);
        revoke(resolved);
      }
    }
    return result;
  };
}

export async function validCbsSession(app: HostApp, token: string, userId: string) {
  try {
    const jwt = app.authManager?.jwt;
    if (!jwt) return true;
    const { blocked, hasLookup } = await checkBlacklists(jwt, token);
    if (blocked) return false;
    const payload = await verifyJwt(jwt, token);
    if (!payload) return hasLookup;
    if (payload.userId !== userId) return false;
    if (typeof payload.jti === 'string' && payload.jti.trim()) {
      if ((await checkBlacklists(jwt, payload.jti)).blocked) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export const identityFields = ['email', 'username', 'employee_no', 'employeeNo', 'feishu_open_id', 'feishuOpenId'];

// Probe the optional schemas just as the shell's drift audit does. Only select
// the linked member and matching decisions, never the full list of identifiers.
async function columns(db: McpDatabase, table: string) {
  const postgres = db.sequelize.getDialect() === 'postgres';
  const rows = await db.sequelize.query(postgres
    ? 'SELECT attname AS name FROM pg_attribute WHERE attrelid=to_regclass($1) AND attnum>0 AND NOT attisdropped'
    : 'SELECT name FROM pragma_table_info($1)',
  { type: 'SELECT', bind: [postgres ? '"' + table + '"' : table] });
  return new Set(rows.map(row => row.name));
}

export async function directoryMembership(db: McpDatabase, userId: string) {
  const fields = await columns(db, 'rd_org_directory_members');
  if (!fields.size) return [];
  const department = fields.has('department_name') ? ', department_name' : '';
  return db.sequelize.query(`SELECT active${department} FROM rd_org_directory_members WHERE linked_user_id=$1`,
    { type: 'SELECT', bind: [userId] });
}

async function channelIdentities(db: McpDatabase, userId: string) {
  const fields = await columns(db, 'sw_user_channel_identities');
  if (!fields.has('user_id') || !fields.has('external_id')) return [];
  const rows = await db.sequelize.query('SELECT external_id FROM sw_user_channel_identities WHERE user_id=$1',
    { type: 'SELECT', bind: [userId] });
  return rows.map(row => typeof row.external_id === 'string' ? row.external_id.trim() : '').filter(Boolean);
}

export async function studioAllowed(db: McpDatabase, user: Record<string, unknown>, role: string,
  directory: Record<string, unknown>[], assignedRoles: readonly string[] = []) {
  // The public shell defaults to a different table name. Always enforce the
  // CBS list when installed, and use the configured name on other hosts.
  let table = 'rd_access_allowlist';
  let fields = await columns(db, table);
  if (!fields.size) {
    const configured = allowlistTable();
    if (configured === table) return true;
    table = configured;
    fields = await columns(db, table);
  }
  if (!fields.size) return true;
  if (!fields.has('status')) return false;

  const bind: string[] = [];
  const param = (value: string) => '$' + bind.push(value);
  const userId = String(user.id);
  const matches = ['user_id', 'userId', 'linked_user_id'].filter(key => fields.has(key))
    .map(key => `"${key}"=${param(userId)}`);
  if (fields.has('identifier_type') && fields.has('identifier_value')) {
    matches.push(`(identifier_type IN ('user_id','userId') AND identifier_value=${param(userId)})`);
    const match = (kind: string, value: unknown, exact = false) => {
      if (typeof value !== 'string' || !value.trim()) return;
      const column = exact ? 'TRIM(identifier_value)' : 'LOWER(TRIM(identifier_value))';
      const normalized = exact ? value.trim() : value.trim().toLowerCase();
      matches.push(`(identifier_type=${param(kind)} AND ${column}=${param(normalized)})`);
    };
    match('email', user.email);
    match('email', user.username);
    match('employee_no', user.employee_no ?? user.employeeNo);
    match('feishu_open_id', user.feishu_open_id ?? user.feishuOpenId, true);
    for (const row of directory) match('department', row.department_name);
    for (const externalId of await channelIdentities(db, userId)) {
      matches.push(`(identifier_type IN ('feishu_open_id','feishu_union_id','union_id','open_id','external_id')
        AND TRIM(identifier_value)=${param(externalId)})`);
    }
  }
  if (!matches.length) return false;
  const rows = await db.sequelize.query(`SELECT status FROM "${table}" WHERE ${matches.join(' OR ')}`,
    { type: 'SELECT', bind });
  // Viewer and administrator exemptions never override an explicit denial.
  if (!rows.length) return role === DESIGN_SYSTEM_VIEWER || role === 'root' || role === 'admin' ||
    assignedRoles.includes('root') || assignedRoles.includes('admin');
  return rows.every(row => String(row.status).trim().toLowerCase() === 'active');
}
