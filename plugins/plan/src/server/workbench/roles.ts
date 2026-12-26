const requestRoles = Symbol('planningRequestRoles');
const unionRole = '__union__';

export interface RoleState {
  currentUser?: { id?: unknown; apiKey?: unknown; unionId?: unknown; union_id?: unknown; username?: unknown; nickname?: unknown };
  currentRole?: unknown;
  currentRoles?: unknown;
  authTokenSource?: unknown;
  authTokenRole?: unknown;
  apiKey?: unknown;
  isApiKey?: boolean;
  [requestRoles]?: { granted: string[]; requested?: string; allowFallback: boolean };
}

export type RoleReader = (id: string | number) => Promise<string[]>;
type AuthCookieName = (type: 'role' | 'authToken', appName?: string) => string;

interface LoginClaims {
  userId?: unknown;
  temp?: unknown;
  jti?: unknown;
  signInTime?: unknown;
  roleName?: unknown;
}

interface RoleContext {
  app: {
    name?: string;
    authManager: { jwt: { decode(token: string): Promise<LoginClaims | null> } };
    db: { getRepository(name: 'issuedTokens'): { findOne(options: object): Promise<{ authenticator?: unknown } | null> } | undefined };
  };
  state: RoleState;
  body?: unknown;
  action?: { resourceName?: string };
  headers: Record<string, string | string[] | undefined>;
  get(name: string): string;
  getBearerToken(): string | undefined;
  cookies: { get(name: string): string | undefined };
  res: { getHeader(name: string): unknown };
  throw(status: number, message: string): never;
}

export const noPlanningAccess = '无规划工作台访问权限';

export function validUserId(id: unknown): id is string | number {
  return (typeof id === 'number' || typeof id === 'string') && Boolean(String(id).trim());
}

export function isRoleScoped(state?: RoleState) {
  return state?.authTokenRole != null || state?.isApiKey === true || Boolean(state?.apiKey || state?.currentUser?.apiKey);
}

async function verifyBrowserSession(ctx: RoleContext, id: string | number, cookieName: AuthCookieName) {
  const source = ctx.state.authTokenSource;
  if (source !== 'cookie' && source !== 'authorization') return false;
  const token = ctx.getBearerToken();
  if (!token || token !== ctx.cookies.get(cookieName('authToken', ctx.app.name))) return false;
  const renewed = ctx.res.getHeader('x-new-token');
  let claims;
  try {
    claims = await ctx.app.authManager.jwt.decode(typeof renewed === 'string' ? renewed : token);
  } catch {
    return false;
  }
  if (claims?.temp !== true || claims.roleName != null || String(claims.userId) !== String(id) ||
    typeof claims.jti !== 'string' || !claims.jti || typeof claims.signInTime !== 'number' || !claims.signInTime) return false;

  // OAuth bridge tokens also use temp and jti but have no authenticator in issuedTokens.
  const issued = await ctx.app.db.getRepository('issuedTokens')?.findOne({
    filter: { jti: claims.jti, userId: id, signInTime: claims.signInTime },
    fields: ['authenticator'], raw: true,
  });
  return typeof issued?.authenticator === 'string' && Boolean(issued.authenticator.trim());
}

export function prepareWorkbenchRoles(resources: readonly string[], readRoles: RoleReader, cookieName: AuthCookieName) {
  return async (ctx: RoleContext, next: () => Promise<unknown>) => {
    const id = ctx.state.currentUser?.id;
    if (!resources.includes(ctx.action?.resourceName ?? '') || !validUserId(id)) return next();

    const scoped = isRoleScoped(ctx.state);
    const tokenRole = typeof ctx.state.authTokenRole === 'string' ? ctx.state.authTokenRole : undefined;
    if (scoped && (!tokenRole || tokenRole === unionRole)) ctx.throw(403, noPlanningAccess);
    const header = ctx.get('X-Role');
    const requested = scoped ? tokenRole : header || ctx.cookies.get(cookieName('role', ctx.app.name));
    const granted = await readRoles(id);
    if (!granted.length) ctx.throw(403, noPlanningAccess);

    const stale = Boolean(requested && requested !== unionRole && requested !== 'anonymous' && !granted.includes(requested));
    const allowFallback = !scoped && (stale || !requested || requested === unionRole) &&
      await verifyBrowserSession(ctx, id, cookieName);
    if (stale && !allowFallback) ctx.throw(403, noPlanningAccess);
    ctx.state[requestRoles] = { granted, requested: allowFallback ? requested || '' : requested, allowFallback };
    if (stale && header) delete ctx.headers['x-role'];
    return next();
  };
}

export async function resolveWorkbenchRoles(id: string | number, state: RoleState | undefined, readRoles: RoleReader) {
  const prepared = state?.[requestRoles];
  const granted = prepared?.granted ?? await readRoles(id);
  const scoped = isRoleScoped(state);
  const current = scoped ? state?.authTokenRole : prepared?.requested ?? state?.currentRole;
  if (scoped && current === unionRole) return [];
  const active = current === unionRole && Array.isArray(state?.currentRoles) ? state.currentRoles : [current];
  const matched = granted.filter((role) => active.includes(role));
  return matched.length || active.includes('anonymous') || scoped || !prepared?.allowFallback ? matched : granted;
}
