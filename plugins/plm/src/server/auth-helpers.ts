import { canPlmAction, plmConstraints, plmDefaults, plmRoles } from './rbac-policy';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { WORKBENCH_WRITE_ALLOWED_ROLES } from '../shared/access-control/roles';
import { queryCanonicalDbRoles } from './access-control/auth-resolver';
import { RdServiceError } from './rd-service';
import { constantTimeTokenEqual } from './pii-guard';

export { WORKBENCH_WRITE_ALLOWED_ROLES };

export const IPD_NODE_ACTIONS: ReadonlySet<string> = new Set([
  'ipdNodeUpdate', 'ipdDeliverableBind', 'ipdPreReviewToggle', 'ipdFormalReviewStart',
  'ipdFormalReviewSubmit', 'ipdFormalReviewGet', 'ipdProjectTeamGet', 'ipdProjectTeamSave',
  'ipdTrDecide', 'ipdFeishuCardSend',
]);
const IPD_ACCOUNT_ROLE_ACTIONS: ReadonlySet<string> = new Set(['ipdFeishuCardSend', 'ipdFormalReviewStart']);
export const IPD_NODE_WRITE_ROLES = plmDefaults['ipd.node.write'];

export const READONLY_ROLE_NAMES = plmConstraints.readonly;

export interface WorkbenchActor {
  sourceChannel?: 'workbench' | 'mcp';
  userId: string | null;
  name: string;
  role?: string;
  roles?: readonly string[];
}

export function getHeaderValue(ctx: ActionContext, headerName: string): string {
  return readHeader(ctx.headers ?? ctx.request?.headers ?? {}, headerName.toLowerCase());
}

function readHeader(headers: ActionContext['headers'], lower: string): string {
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      if (Array.isArray(v)) return v[0] ?? '';
      return typeof v === 'string' ? v : '';
    }
  }
  return '';
}

export function getBearerToken(ctx: ActionContext): string {
  const raw = getHeaderValue(ctx, 'authorization').trim();
  if (!raw.toLowerCase().startsWith('bearer ')) return '';
  return raw.slice(7).trim();
}

export function getRequestBody(ctx: ActionContext): Record<string, unknown> {
  const fromValues = ctx.action?.params?.values;
  if (fromValues && typeof fromValues === 'object' && !Array.isArray(fromValues)) {
    return fromValues as Record<string, unknown>;
  }
  const fromBody = ctx.request?.body;
  if (fromBody && typeof fromBody === 'object' && !Array.isArray(fromBody)) {
    return fromBody as Record<string, unknown>;
  }
  return {};
}

// A personal vote is authorized by the stored assignment. Starting or concluding
// a review still requires the full project and node write checks.
export function isPersonalReviewRequest(name: string, ctx: ActionContext): boolean {
  if (name !== 'ipdFormalReviewGet' && name !== 'ipdFormalReviewSubmit') return false;
  if (ctx.state.feishuOidcSignoff || ctx.state.isApiKey || ctx.state.authTokenRole ||
      ctx.state.sourceChannel === 'mcp') return false;
  if (name === 'ipdFormalReviewGet') return true;
  const body = getRequestBody(ctx);
  return !('overallDecision' in body) && ('roleKey' in body || 'itemKey' in body);
}

export function getQueryString(ctx: ActionContext, key: string): string | undefined {
  const fromAction = ctx.action?.params?.[key];
  if (typeof fromAction === 'string') return fromAction;
  if (typeof fromAction === 'number') return String(fromAction);

  const fromQuery = ctx.request?.query?.[key];
  if (Array.isArray(fromQuery)) return fromQuery[0];
  if (typeof fromQuery === 'string') return fromQuery;
  return undefined;
}

export function getProjectQuery(ctx: ActionContext): string | undefined {
  for (const key of ['projectId', 'project_id', 'projectWorkItemId', 'project_work_item_id']) {
    const id = getQueryString(ctx, key)?.trim();
    if (id) return id;
  }
}

function normalizeRoleEntry(r: unknown): string {
  if (typeof r === 'string') return r.trim();
  if (r && typeof r === 'object') {
    const obj = r as { name?: unknown; roleName?: unknown };
    if (typeof obj.name === 'string' && obj.name.trim()) return obj.name.trim();
    if (typeof obj.roleName === 'string' && obj.roleName.trim()) return obj.roleName.trim();
  }
  return '';
}

function normalizeRoleArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const item of raw) {
    const name = normalizeRoleEntry(item);
    if (name) out.add(name);
  }
  return Array.from(out);
}

// The read cache copies state into a DB-backed context. Koa's header getters
// can disappear in that copy, so carry only the requested restriction with it.
const REQUEST_ROLE = Symbol('rd.requestRole');
type RoleState = ActionContext['state'] & { [REQUEST_ROLE]?: string };

function requestedRole(ctx: ActionContext): string {
  const saved = (ctx.state as RoleState)?.[REQUEST_ROLE];
  if (saved) return saved;
  const header =
    getHeaderValue(ctx, 'x-role') ||
    readHeader(ctx.request?.headers ?? {}, 'x-role') ||
    readHeader((ctx as { req?: { headers?: ActionContext['headers'] } }).req?.headers ?? {}, 'x-role');
  if (header) return header.trim();
  const value = typeof ctx.get === 'function' ? ctx.get('X-Role') : '';
  return typeof value === 'string' ? value.trim() : '';
}

export interface ExtractRoleOptions {
  ipdNode?: boolean;
  /** Live DB assignments replace session claims when available. */
  dbRoles?: readonly string[];
  /**
   * When true, requires an explicit active-role signal (`ctx.state.currentRole`,
   * `ctx.state.currentRoles`, or `X-Role` header). Contexts that only carry
   * `currentUser.roles` without an active role fail closed (`[]`).
   */
  requireActiveRole?: boolean;
}

/**
 * Extracts effective role names for the current request with strict narrow-only semantics:
 * - Relies on middleware-verified role sets (`currentUser.roles` and/or NocoBase union-mode `currentRoles`).
 * - Can ONLY narrow within the verified assigned/active role pool, NEVER escalate.
 * - Supports NocoBase single-role mode, API Token role pinning, and `__union__` + `currentRoles` mode.
 * - Fail-closed (`[]`) when role profile proof is missing, revoked (`roles: []`), or `X-Role` attempts
 *   to escalate or widen outside the verified active role pool.
 */
export function extractRoleNames(
  ctx: ActionContext,
  options: ExtractRoleOptions = {},
): string[] {
  const requireActiveRole = options.requireActiveRole === true;
  const roles = options.dbRoles ?? ctx.state?.currentUser?.roles;
  const hasExplicitUserRoles = Array.isArray(roles);
  const assignedRoles = new Set<string>(normalizeRoleArray(roles));

  const hasVerifiedCurrentRoles = Array.isArray(ctx.state?.currentRoles);
  const verifiedCurrentRoles = normalizeRoleArray(ctx.state?.currentRoles);

  const stateRole = normalizeRoleEntry(ctx.state?.currentRole);
  const headerRole = requestedRole(ctx);

  const selected = stateRole || headerRole;

  // Sending cards and starting reviews follow the account's live DB assignments,
  // whichever writable role is active. Read-only narrowing, pinned tokens, MCP
  // calls and roles outside the verified session keep the normal rules below.
  const active = stateRole === '__union__' ? headerRole : selected;
  if (options.ipdNode && options.dbRoles && IPD_ACCOUNT_ROLE_ACTIONS.has(ctx.action?.actionName ?? '') &&
      active && active !== '__union__' && (!headerRole || headerRole === active) &&
      !(stateRole === '__union__' && active.toLowerCase() === 'root') &&
      !READONLY_ROLE_NAMES.has(active) && assignedRoles.has(active) &&
      (!hasVerifiedCurrentRoles || verifiedCurrentRoles.includes(active)) &&
      !ctx.state.authTokenRole && !ctx.state.isApiKey && ctx.state.sourceChannel !== 'mcp') {
    return Array.from(assignedRoles);
  }

  // The host can echo the default role in both fields even with multiple
  // active roles. Only node actions use that verified pool. Explicit narrowing,
  // pinned tokens and union-mode requests retain the normal rules below.
  if (options.ipdNode && verifiedCurrentRoles.length > 1 && selected && selected !== '__union__' &&
      (!headerRole || headerRole === selected) && !READONLY_ROLE_NAMES.has(selected) &&
      !ctx.state.authTokenRole && !ctx.state.isApiKey && ctx.state.sourceChannel !== 'mcp') {
    const pool = verifiedCurrentRoles.filter(role => !hasExplicitUserRoles || assignedRoles.has(role));
    return pool.includes(selected) ? pool : [];
  }

  if (hasExplicitUserRoles) {
    if (assignedRoles.size === 0) {
      return [];
    }

    let activePool: string[];
    if (stateRole === '__union__') {
      // NocoBase union mode MUST carry middleware-verified `ctx.state.currentRoles`.
      // Missing `currentRoles` fails closed ([]), never widening to all assigned roles.
      activePool = hasVerifiedCurrentRoles
        ? verifiedCurrentRoles.filter((r) => assignedRoles.has(r))
        : [];
    } else if (stateRole) {
      if (hasVerifiedCurrentRoles) {
        activePool =
          assignedRoles.has(stateRole) && verifiedCurrentRoles.includes(stateRole)
            ? [stateRole]
            : [];
      } else {
        activePool = assignedRoles.has(stateRole) ? [stateRole] : [];
      }
    } else if (hasVerifiedCurrentRoles) {
      activePool = verifiedCurrentRoles.filter((r) => assignedRoles.has(r));
    } else if (requireActiveRole && !headerRole) {
      // No active role signal on request context -> fail closed instead of granting all assigned roles.
      return [];
    } else {
      activePool = Array.from(assignedRoles);
    }

    if (!headerRole) {
      return activePool;
    }
    if (headerRole === '__union__') {
      return stateRole === '__union__' ? activePool : [];
    }
    if (stateRole === '__union__') {
      if (headerRole.toLowerCase() === 'root') {
        return [];
      }
      const isTokenPinned = Boolean(ctx.state?.authTokenRole) || ctx.state?.isApiKey === true;
      if (activePool.includes(headerRole)) {
        return [headerRole];
      }
      if (!hasVerifiedCurrentRoles && !isTokenPinned && assignedRoles.has(headerRole)) {
        return [headerRole];
      }
      return [];
    }
    if (activePool.includes(headerRole)) {
      return [headerRole];
    }
    // Allow explicit narrowing to a read-only role that the user genuinely owns
    if (READONLY_ROLE_NAMES.has(headerRole) && assignedRoles.has(headerRole) && activePool.length > 0) {
      return [headerRole];
    }
    return [];
  }

  if (hasVerifiedCurrentRoles) {
    if (verifiedCurrentRoles.length === 0) {
      return [];
    }
    let activePool = verifiedCurrentRoles;
    if (stateRole && stateRole !== '__union__') {
      activePool = activePool.includes(stateRole) ? [stateRole] : [];
    }
    if (!headerRole) {
      return activePool;
    }
    if (headerRole === '__union__') {
      return stateRole === '__union__' ? activePool : [];
    }
    if (stateRole === '__union__') {
      if (headerRole.toLowerCase() === 'root') {
        return [];
      }
      const isTokenPinned = Boolean(ctx.state?.authTokenRole) || ctx.state?.isApiKey === true;
      if (activePool.includes(headerRole)) {
        return [headerRole];
      }
      if (!hasVerifiedCurrentRoles && !isTokenPinned && assignedRoles.has(headerRole)) {
        return [headerRole];
      }
      return [];
    }
    if (activePool.includes(headerRole)) {
      return [headerRole];
    }
    if (
      READONLY_ROLE_NAMES.has(headerRole) &&
      verifiedCurrentRoles.includes(headerRole) &&
      activePool.length > 0
    ) {
      return [headerRole];
    }
    return [];
  }

  // Missing both `currentUser.roles` and middleware-verified `currentRoles`: fail closed.
  return [];
}

export function hasAnyRole(ctx: ActionContext, allowed: readonly string[]): boolean {
  const roles = extractRoleNames(ctx);
  return roles.some((role) => allowed.includes(role));
}

export async function loadUserRolesFromDb(
  ctx: ActionContext,
  userId: string | number,
): Promise<string[]> {
  const db = ctx.db;
  if (!db) return [];

  const roles = new Set<string>();

  if (typeof db.getRepository === 'function') {
    try {
      const rolesUsersRepo = db.getRepository('rolesUsers');
      if (rolesUsersRepo && typeof rolesUsersRepo.find === 'function') {
        const rows = await rolesUsersRepo.find({ filter: { userId } });
        if (Array.isArray(rows)) {
          for (const row of rows) {
            const plain = typeof row?.toJSON === 'function' ? row.toJSON() : row;
            const name =
              (typeof plain?.roleName === 'string' && plain.roleName.trim()) ||
              (typeof plain?.role_name === 'string' && plain.role_name.trim()) ||
              '';
            if (name) roles.add(name);
          }
        }
      }
    } catch {
      // Fall through
    }
  }

  if (roles.size === 0 && typeof db.getCollection === 'function') {
    try {
      const rolesUsersCol = db.getCollection('rolesUsers');
      if (rolesUsersCol?.model && typeof rolesUsersCol.model.findAll === 'function') {
        const rows = await rolesUsersCol.model.findAll({ where: { userId } });
        if (Array.isArray(rows)) {
          for (const row of rows) {
            const plain = typeof row?.toJSON === 'function' ? row.toJSON() : row;
            const name =
              (typeof plain?.roleName === 'string' && plain.roleName.trim()) ||
              (typeof plain?.role_name === 'string' && plain.role_name.trim()) ||
              '';
            if (name) roles.add(name);
          }
        }
      }
    } catch {
      // Fall through
    }
  }

  if (roles.size === 0 && typeof db.getRepository === 'function') {
    try {
      const usersRepo = db.getRepository('users');
      if (usersRepo && typeof usersRepo.findOne === 'function') {
        const userRecord = await usersRepo.findOne({
          filterByTk: userId,
          appends: ['roles'],
        });
        const plain = typeof userRecord?.toJSON === 'function' ? userRecord.toJSON() : userRecord;
        if (Array.isArray(plain?.roles)) {
          for (const r of plain.roles) {
            const name = normalizeRoleEntry(r);
            if (name) roles.add(name);
          }
        }
      }
    } catch {
      // Fail closed: return empty set
    }
  }

  return Array.from(roles);
}

// Only live assignments can grant access. Host role selection and token pinning
// can narrow those assignments, never restore a role revoked since login.
export async function resolveLiveRoleNames(
  ctx: ActionContext,
  db: Database,
  { requireActiveRole = false, ipdNode = false } = {},
): Promise<string[]> {
  await hydrateNocoBaseAuthIfNeeded(ctx);
  const user = ctx.state?.currentUser;
  const id = String(user?.id ?? '').trim();
  if (!user || !id || user.isGuest || ctx.state.feishuOidcSignoff ||
      [id, user.username].some(value => /^(guest|anonymous)$/i.test(String(value).trim()))) return [];

  const result = await queryCanonicalDbRoles(ctx.db ?? db, id, ctx);
  if (result.dbQueryFailed || result.hasOnlyGuestRole) return [];
  if (!result.verifiedFromDb) {
    // Only isolated PLM unit fixtures without a role store use middleware roles alone.
    return requireActiveRole && process.env.NODE_ENV === 'test'
      ? extractRoleNames(ctx, { requireActiveRole }) : [];
  }
  if (ipdNode) {
    // A single-role user snapshot can omit other active roles. Require host
    // proof of the session, then intersect currentRoles with live assignments.
    if (requireActiveRole && !extractRoleNames(ctx, { requireActiveRole, ipdNode }).length) return [];
    return extractRoleNames(ctx, { dbRoles: result.roles, requireActiveRole, ipdNode });
  }
  if (requireActiveRole) {
    return extractRoleNames(ctx, { requireActiveRole }).filter(role => result.roles.includes(role));
  }
  return extractRoleNames(ctx, { dbRoles: result.roles });
}

export async function resolveEffectiveRoleNames(
  ctx: ActionContext,
  db: Database = ctx.db,
): Promise<string[]> {
  return resolveLiveRoleNames(ctx, db, { requireActiveRole: true });
}

/**
 * Fail-closed write-permission guard for `loggedIn` workbench mutation actions.
 * Blocks unauthenticated callers (401), read-only active roles such as `mcp_readonly` (403),
 * forged `X-Role` headers (403), and missing/revoked role profiles (403) before any DB or disk write.
 */
export async function requireWorkbenchWriteAccess(
  ctx: ActionContext,
  db: Database,
  actionLabel: string,
  allowedRoles: readonly string[] = IPD_NODE_ACTIONS.has(actionLabel) ? plmRoles('ipd.node.write') : WORKBENCH_WRITE_ALLOWED_ROLES,
): Promise<{ ok: true; actor: WorkbenchActor; roles: string[] } | { ok: false }> {
  await hydrateNocoBaseAuthIfNeeded(ctx);
  const user = ctx.state?.currentUser;
  if (!user || typeof user !== 'object') {
    sendError(ctx, 401, 'UNAUTHENTICATED', `请先登录研发工作台后再执行「${actionLabel}」`);
    return { ok: false };
  }

  const roles = await resolveLiveRoleNames(ctx, db, {
    requireActiveRole: true, ipdNode: IPD_NODE_ACTIONS.has(actionLabel),
  });
  if (!roles.some((role) => allowedRoles.includes(role))) {
    sendError(
      ctx,
      403,
      'FORBIDDEN_WRITE_ROLE',
      `当前激活角色无权执行「${actionLabel}」（只读角色或未授权角色已阻断）`,
      { roles },
    );
    return { ok: false };
  }

  return { ok: true, actor: getActorFromContext(ctx, roles), roles };
}

export async function hydrateNocoBaseAuthIfNeeded(ctx: ActionContext): Promise<void> {
  const headerRole = requestedRole(ctx);
  if (headerRole && ctx.state) (ctx.state as RoleState)[REQUEST_ROLE] = headerRole;
  if (ctx.state?.currentUser?.id) return;
  const bearer = getBearerToken(ctx);
  if (!bearer) return;
  if (typeof ctx.auth?.check !== 'function') return;
  try {
    const checkedUser = await ctx.auth.check();
    if (!checkedUser || typeof checkedUser !== 'object') return;
    const plainUser =
      typeof checkedUser.toJSON === 'function' ? checkedUser.toJSON() : { ...checkedUser };
    if (plainUser.id === undefined || plainUser.id === null) return;

    // NEVER trust client-supplied X-Role or unverified roles; always load canonical roles from DB
    const dbRoles = await loadUserRolesFromDb(ctx, plainUser.id);
    ctx.state.currentUser = {
      ...plainUser,
      roles: dbRoles,
    };

    if (!ctx.state.currentRole && headerRole && dbRoles.includes(headerRole)) {
      ctx.state.currentRole = headerRole;
    }
  } catch {
    // Graceful fail-closed no-op: token may be an external Bearer secret or invalid JWT
  }
}

export async function isAuthorizedForSync(
  ctx: ActionContext,
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  const expectedToken = (env.RD_SYNC_TOKEN ?? '').trim();
  const bearer = getBearerToken(ctx);
  if (expectedToken && bearer && constantTimeTokenEqual(expectedToken, bearer)) {
    return true;
  }
  await hydrateNocoBaseAuthIfNeeded(ctx);
  return canPlmAction('sync.run', extractRoleNames(ctx));
}

export async function isAuthorizedForHubSummary(
  ctx: ActionContext,
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  const expectedToken = (env.RD_HUB_SUMMARY_TOKEN ?? '').trim();
  const bearer = getBearerToken(ctx);
  if (expectedToken && bearer && constantTimeTokenEqual(expectedToken, bearer)) {
    return true;
  }
  const roles = await resolveLiveRoleNames(ctx, ctx.db);
  if (!canPlmAction('hub.summary', roles)) {
    throw new RdServiceError('FORBIDDEN', 403, '无权访问研发工作台摘要');
  }
  return true;
}

export function getActorFromContext(
  ctx: ActionContext,
  roles = extractRoleNames(ctx, { ipdNode: !ctx.action?.actionName || IPD_NODE_ACTIONS.has(ctx.action.actionName) }),
): WorkbenchActor {
  const user = ctx.state?.currentUser;
  if (!user) {
    return { userId: null, name: '研发工程师' };
  }
  const userId =
    user.id !== undefined && user.id !== null && String(user.id).trim() !== ''
      ? String(user.id).trim()
      : null;
  const name =
    (typeof user.nickname === 'string' && user.nickname.trim()) ||
    (typeof user.username === 'string' && user.username.trim()) ||
    (typeof user.email === 'string' && user.email.trim()) ||
    (userId ? `用户#${userId}` : '研发工程师');
  const role = plmConstraints.rolePriority.find(candidate => roles.includes(candidate)) ?? roles[0];
  return { userId, name, role, roles, ...(ctx.state.sourceChannel === 'mcp' && { sourceChannel: 'mcp' as const }) };
}

export function sendError(
  ctx: ActionContext,
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
): void {
  ctx.withoutDataWrapping = true;
  ctx.status = status;
  ctx.body = {
    error: {
      code,
      message,
      ...(details ?? {}),
    },
    code,
    message,
    ...(details ?? {}),
  };
}
