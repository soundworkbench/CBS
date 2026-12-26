import { platformTables, registerPlatformConfigs, syncPlatformConfigs } from './platform-config';
export { createPlatformConfigService, platformConfigRegistry, ConfigError } from './platform-config';
export { workingHoursBetween, addWorkingDays, canPerformPolicyAction } from '../shared/platform-config';
import { registerSecurityGuard } from './security-guard';
import { registerBlueprints } from './blueprints';
import { GUARD_EVENTS, syncSecurityGuard } from './security-guard-store';
export { buildWatermarkPayload, SecurityGuardError } from './security-guard';
import { FEEDBACK_COLLECTION, registerFeedback } from './feedback';
import { dispatcherRole, registerNotifications } from './notifications';
import { notificationTables, syncNotifications } from './notification-store';
import { ATTACHMENTS, registerAttachments } from './attachments';
export { LocalAttachmentStorage, ThumbnailCachePipeline, MCP_DOMAIN_COVERAGE_MANIFEST } from './attachments';
import { EXCEPTIONS } from './admin-drift';
import { GOVERNANCE, registerAdminCenter, syncGovernance } from './admin-center';
import { registerMcp } from './plugin';
import { internalStudioActions, registerDesignStudio } from './design-studio';
import { studioSignOut, type StudioJwt } from './design-studio-access';
import { privateMcpCollections, syncMcpCollections, type McpDatabase } from './mcp-keys';
import { Plugin } from '@nocobase/server';
import { z } from 'zod';
import { canonicalLocation, isBusinessDomain, shellOrganization } from '../shared/catalog';
import {
  createDesignSystemDomain,
  DESIGN_SYSTEM_DOMAIN_ID,
  DESIGN_SYSTEM_VIEWER,
  designAccessRole,
  designSystemDomains,
  DESIGN_SYSTEM_PATH,
  isDesignOnlyViewer,
  isDesignSystemPath,
} from '../shared/design-system';
import { PENDING_TTL_MS, pendingScopeKey, summarizePendingItems } from '../shared/pending-dedupe';
import { menuLinks, pathWithin, resolveDomainBlueprintMeta, shellPath, workbenchDomainSchema, type ShellBootstrap, type ShellPendingSummary, type ShellPreferences, type WorkbenchDomain,
  type WorkbenchMenu, type WorkbenchRegistration } from '../shared/registration';
import { serverBlueprintRegistry, serverWorkbenchRegistry } from '../shared/server-registry';
import { adapterPending, adapterResults, pendingTables, searchTables, type SearchDatabase } from './data';
import { activeRoleScope, recoverStaleRoleHeader, resolveGrantedRoles, type RoleGrant, type RoleRequest } from './roles';
import {
  computeRuntimeConfigFingerprint,
  createDefaultRuntimeConfig,
  loadRuntimeConfig,
  runtimeConfigInputSchema,
  type RuntimeConfig,
} from './runtime-config';

export * from '../shared/mcp-registry';

export {
  serverWorkbenchRegistry,
  computeRuntimeConfigFingerprint,
  createDefaultRuntimeConfig,
  loadRuntimeConfig,
  runtimeConfigInputSchema,
  type RuntimeConfig,
};

export function applyTrustedProxy(app: unknown, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.WORKBENCH_TRUST_PROXY !== 'true') return false;
  if (!app || typeof app !== 'object') return false;
  (app as { proxy?: boolean }).proxy = true;
  return true;
}

const RESOURCE = 'workbenchShell';
const PREFS = 'wb_user_shell_prefs';
const PREF_FIELDS = z.object({
  favorites: z.array(shellPath).max(32),
  defaultHome: shellPath.nullable(),
  theme: z.enum(['system', 'light', 'dark']),
});
const PREF_UPDATE = PREF_FIELDS.partial().strict().refine((value) => Object.keys(value).length > 0);
interface Context extends RoleRequest {
  action?: { resourceName?: string; actionName?: string; params?: { values?: unknown } };
  query?: Record<string, unknown>;
  method?: string;
  path?: string;
  request: { method: string; path?: string; body?: unknown };
  cookies?: { get(name: string): string | undefined };
  auth?: { check?(): Promise<{ id?: unknown } | null | undefined> };
  status?: number;
  type?: string;
  body: unknown;
  withoutDataWrapping?: boolean;
  set(name: string, value: string): void;
  throw(status: number, message: string): never;
}
export type Handler = (ctx: Context, next: () => Promise<unknown>) => Promise<unknown>;
type PreferencesRow = Partial<ShellPreferences> & { user_id: string };
interface PreferencesCollection {
  model: {
    findByPk(id: string, options: { raw: true }): Promise<PreferencesRow | null>;
    upsert(values: PreferencesRow): Promise<unknown>;
    sync(options: { force: false; alter: false }): Promise<unknown>;
  };
}

export interface HostDatabase extends SearchDatabase {
  getRepository(name: string): { find(options: object): Promise<RoleGrant[]> } | undefined;
  collection(definition: object): PreferencesCollection;
  getCollection(name: string): PreferencesCollection;
}

export interface HostApp {
  proxy?: boolean;
  use?(handler: Handler, options: { tag: string; before: string[] }): void;
  authManager?: { jwt?: StudioJwt };
  resourceManager: {
    use(handler: Handler, options: { tag: string; before: 'setCurrentRole'; after: 'auth' } | { tag: string; before: 'auth' }): void;
    define(definition: { name: string; actions: Record<string, Handler>; only: string[] }): void;
  };
  acl: { allow(resource: string, actions: string[], role: 'loggedIn' | 'public'): void };
}

const MENU_RESOLVER_TIMEOUT_MS = 3000;

function hasRequiredRole(entry: { requiredRoles?: string[] }, roles: readonly string[]) {
  return !entry.requiredRoles?.length || entry.requiredRoles.some(role => roles.includes(role));
}

function isVisibleDomainItem(domainId: string, item: { path: string }, roles: readonly string[]) {
  if (isDesignSystemPath(item.path)) return !!designAccessRole(roles);
  const audit = roles.some(role => ['root', 'ontology_reader', 'ontology_reviewer', 'ontology_steward'].includes(role));
  return domainId !== 'platform' || audit || !pathWithin(item.path, '/platform/audit');
}

function filterDomainMenus(domainId: string, menus: readonly WorkbenchMenu[], roles: readonly string[]): WorkbenchMenu[] {
  return menus
    .filter(item => hasRequiredRole(item, roles) && isVisibleDomainItem(domainId, item, roles))
    .map(item => item.children
      ? { ...item, children: item.children.filter(child => hasRequiredRole(child, roles) && isVisibleDomainItem(domainId, child, roles)) }
      : item);
}

function toPublicDomain(registration: WorkbenchRegistration, blueprintIds?: ReadonlySet<string>): WorkbenchDomain {
  const {
    searchAdapter: _search,
    pendingCountAdapter: _pending,
    prefetch: _prefetch,
    resolveMenus: _resolveMenus,
    ...domain
  } = registration;
  if (domain.systemBlueprint) {
    return { ...domain, systemBlueprint: resolveDomainBlueprintMeta(domain) };
  }
  if (blueprintIds?.size) {
    const baseSlug = domain.basePath.replace(/^\//, '');
    const matchedId = blueprintIds.has(domain.id) ? domain.id
      : blueprintIds.has(baseSlug) ? baseSlug : undefined;
    if (matchedId) {
      return {
        ...domain,
        systemBlueprint: { route: '/blueprint/' + encodeURIComponent(matchedId), label: '系统蓝图' },
      };
    }
  }
  return domain;
}

async function resolveDynamicMenus(
  domain: WorkbenchRegistration,
  userId: string,
  roles: readonly string[],
): Promise<WorkbenchRegistration> {
  if (!domain.resolveMenus) return domain;
  const inputMenus = domain.menus.map(item =>
    item.children ? { ...item, children: item.children.map(child => ({ ...child })) } : { ...item });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Menu resolver timeout')), MENU_RESOLVER_TIMEOUT_MS);
    });
    const resolved = await Promise.race([
      Promise.resolve().then(() => domain.resolveMenus!({ userId, roles }, inputMenus)),
      timeout,
    ]);
    const parsed = workbenchDomainSchema.safeParse({
      ...toPublicDomain(domain),
      menus: resolved,
    });
    if (!parsed.success) return domain;
    return {
      ...domain,
      menus: filterDomainMenus(domain.id, parsed.data.menus, roles),
    };
  } catch {
    return domain;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function visibleDomains(registrations: readonly WorkbenchRegistration[], roles: readonly string[]): WorkbenchRegistration[] {
  if (isDesignOnlyViewer(roles)) return designSystemDomains(registrations.filter(isBusinessDomain));
  const catalog = shellOrganization.shell.domains;
  const domainIds = Object.keys(catalog);
  if (!domainIds.includes(DESIGN_SYSTEM_DOMAIN_ID)) {
    const platformIndex = domainIds.indexOf('platform');
    domainIds.splice(platformIndex < 0 ? domainIds.length : platformIndex, 0, DESIGN_SYSTEM_DOMAIN_ID);
  }
  const order = new Map(domainIds.map((id, index) => [id, index]));
  const businessRoles = roles.filter(role => role !== DESIGN_SYSTEM_VIEWER);
  return registrations.filter(isBusinessDomain).filter(domain => domain.id === DESIGN_SYSTEM_DOMAIN_ID
    ? designAccessRole(roles) && hasRequiredRole(domain, roles)
    : hasRequiredRole(domain, businessRoles)).map(domain => ({
    ...domain,
    shortName: catalog[domain.id] ?? domain.shortName,
    menus: filterDomainMenus(domain.id, domain.menus, roles),
    settings: domain.settings?.filter(item => hasRequiredRole(item, roles) && isVisibleDomainItem(domain.id, item, roles)),
  }))
    .sort((a, b) => (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.id) ?? Number.MAX_SAFE_INTEGER));
}

function visibleBlueprintIds(
  registrations: readonly WorkbenchRegistration[], roles: readonly string[], blueprintIds: ReadonlySet<string>,
) {
  const visible = visibleDomains(registrations, roles);
  const visibleIds = new Set(visible.map(domain => domain.id));
  const allowed = new Set<string>();
  for (const domain of visible) {
    // Use the same explicit route, domain ID or base-path fallback as bootstrap.
    const route = toPublicDomain(domain, blueprintIds).systemBlueprint?.route;
    const id = /^\/blueprint\/([^/]+)$/.exec(route ?? '')?.[1] ?? domain.id;
    // An alias must never grant access to another, hidden domain's own ID.
    if (!visibleIds.has(id) && registrations.some(owner => owner.id === id)) continue;
    allowed.add(id);
  }
  return allowed;
}

export function resolvePreferences(
  row: Partial<Record<keyof ShellPreferences, unknown>> | null, domains: readonly WorkbenchDomain[],
): ShellPreferences {
  const favorites = PREF_FIELDS.shape.favorites.safeParse(row?.favorites).data ?? [];
  const defaultHome = PREF_FIELDS.shape.defaultHome.safeParse(row?.defaultHome).data;
  const theme = PREF_FIELDS.shape.theme.safeParse(row?.theme).data ?? 'system';
  const paths = new Set(domains.flatMap((domain) => menuLinks(domain.menus).map(({ path }) => path)));
  const homes = new Set(domains.filter(isBusinessDomain).map(({ basePath }) => basePath));
  // Saved paths can predate a workbench rename, such as /rd before /plm.
  const current = (path: string) => canonicalLocation(path, domains);
  const home = defaultHome && current(defaultHome);
  return {
    favorites: [...new Set(favorites.map(current).filter((path) => paths.has(path)))],
    defaultHome: home && homes.has(home) ? home : null,
    theme,
  };
}

export function landingPath(domains: readonly WorkbenchDomain[], roles: string[], preferences: ShellPreferences) {
  domains = domains.filter(isBusinessDomain);
  if (isDesignOnlyViewer(roles)) return designSystemDomains(domains).length ? DESIGN_SYSTEM_PATH : '/';
  const pinned = domains.find(({ basePath }) => basePath === preferences.defaultHome);
  if (pinned) return pinned.basePath;
  const roleLanding = Object.entries(shellOrganization.shell.landingByRole)
    .filter(([role]) => roles.includes(role))
    .map(([, id]) => domains.find((domain) => domain.id === id)?.basePath)
    .find(Boolean);
  return roleLanding ?? domains.find(({ id }) => id === 'hub')?.basePath ??
    domains.find(({ id }) => id !== DESIGN_SYSTEM_DOMAIN_ID)?.basePath ??
    domains[0]?.basePath ?? '/';
}

function authenticatedUserId(ctx: Context): string | number {
  const id = ctx.state?.currentUser?.id;
  if ((typeof id !== 'string' && typeof id !== 'number') || !String(id).trim()) ctx.throw(401, 'Sign in to continue');
  return id;
}

const PENDING_CAPACITY = 500;
type PendingEntry = { task: Promise<ShellPendingSummary> } | { summary: ShellPendingSummary; expires: number };

function createPendingReader(db: SearchDatabase, registry: ReturnType<typeof serverWorkbenchRegistry>) {
  let snapshot = registry.getSnapshot();
  const cache = new Map<string, PendingEntry>();
  return function read(id: string, roles: string[], domains: WorkbenchRegistration[], load: boolean) {
    if (isDesignOnlyViewer(roles)) return { count: 0, items: [] };
    // A registration can replace its adapter without changing the domain path.
    const current = registry.getSnapshot();
    if (current !== snapshot) {
      cache.clear();
      snapshot = current;
    }
    const key = pendingScopeKey(id, roles, domains);
    const entry = cache.get(key);
    if (entry && 'summary' in entry) {
      if (entry.expires > Date.now()) return entry.summary;
      cache.delete(key);
    }
    // A normal bootstrap never joins an outstanding read.
    if (!load) return { count: 0, items: [] };
    if (entry && 'task' in entry) return entry.task;

    const task: Promise<ShellPendingSummary> = Promise.all([
      pendingTables(db, domains, roles, id),
      adapterPending(domains, { userId: id, roles }),
    ]).then(([tableItems, adapters]) => {
      const deduped = summarizePendingItems(
        [...tableItems, ...adapters.flatMap(({ items }) => items)], { userId: id },
      );
      const countOnly = adapters.reduce((sum, entry) => sum + (entry.items.length ? 0 : entry.count), 0);
      const summary = { count: deduped.count + countOnly, items: deduped.items };
      // adapterPending omits rejected domains. Serve partial results only to current callers.
      if (adapters.length === domains.length && cache.get(key) === flight) {
        cache.set(key, { summary, expires: Date.now() + PENDING_TTL_MS });
      }
      return summary;
    }).finally(() => {
      if (cache.get(key) === flight) cache.delete(key);
    });
    const flight = { task };
    if (cache.size >= PENDING_CAPACITY) cache.delete(cache.keys().next().value!);
    cache.set(key, flight);
    return task;
  };
}

export class WorkbenchShellPlugin extends Plugin {
  async upgrade() {
    const db = this.db as unknown as McpDatabase;
    await syncMcpCollections(db);
    await syncGovernance(db);
    await db.getCollection(ATTACHMENTS).model.sync({ force: false, alter: false });
    await syncNotifications(db);
    await db.getCollection(FEEDBACK_COLLECTION).model.sync({ force: false, alter: false });
    await syncSecurityGuard(db);
    await syncPlatformConfigs(db);
  }

  async install() {
    await this.db.getCollection(PREFS).model.sync({ force: false, alter: false });
    await this.upgrade();
  }

  async load() {
    applyTrustedProxy(this.app);
    const registry = serverWorkbenchRegistry(this.app);
    if (!registry.getSnapshot().some((domain) => domain.id === DESIGN_SYSTEM_DOMAIN_ID)) {
      registry.register(createDesignSystemDomain());
    }
    const preferences = this.db.collection({
      name: PREFS, tableName: PREFS, autoGenId: false, timestamps: false,
      createdAt: false, updatedAt: false,
      fields: [
        { name: 'user_id', type: 'string', primaryKey: true, allowNull: false },
        { name: 'favorites', type: 'json', allowNull: true },
        { name: 'defaultHome', type: 'string', length: 512, allowNull: true },
        { name: 'theme', type: 'string', allowNull: true },
      ],
    }).model;
    const readGrants = async (userId: string | number) => await this.db.getRepository('rolesUsers')?.find({
      filter: { userId }, fields: ['roleName', 'default'], raw: true,
    }) ?? [];
    const action = (method: 'GET' | 'POST', run: (
      ctx: Context, userId: string, roles: string[], domains: WorkbenchRegistration[],
    ) => Promise<unknown>): Handler => async (ctx, next) => {
      const id = authenticatedUserId(ctx);
      if (ctx.request.method !== method) ctx.throw(405, 'Method not allowed');
      ctx.set('Cache-Control', 'no-store');
      const grants = await readGrants(id);
      const { activeRole, activeRoles, isApiKey } = activeRoleScope(ctx.state);
      const roles = resolveGrantedRoles(activeRole, activeRoles, grants.map(({ roleName }) => roleName), isApiKey);
      if (!roles.length) ctx.throw(403, 'A verified role is required');
      ctx.withoutDataWrapping = true;
      ctx.body = { data: await run(ctx, String(id), roles, visibleDomains(registry.getSnapshot(), roles)) };
      return next();
    };
    const pendingFor = createPendingReader(this.db, registry);
    const db = this.db as unknown as McpDatabase;
    const studio = registerDesignStudio(this.app, db);
    const actions = {
      bootstrap: action('GET', async (ctx, id, roles, domains): Promise<ShellBootstrap> => {
        const [resolvedDomains, row, pending] = await Promise.all([
          Promise.all(domains.map(domain => resolveDynamicMenus(domain, id, roles))),
          preferences.findByPk(id, { raw: true }),
          pendingFor(id, roles, domains, ctx.query?.includePending === '1'),
        ]);
        const availableDomains = studio.bootstrap.enabled ? resolvedDomains : resolvedDomains.map(domain =>
          domain.id === DESIGN_SYSTEM_DOMAIN_ID
            ? { ...domain, menus: domain.menus.filter(item => item.key !== 'studio') }
            : domain);
        const prefs = resolvePreferences(row, availableDomains);
        const blueprintIds = isDesignOnlyViewer(roles) ? undefined
          : new Set(serverBlueprintRegistry(this.app).listSummaries().map(({ id: bpId }) => bpId));
        return {
          viewerKey: id, roles,
          designStudio: availableDomains.some(domain => domain.id === DESIGN_SYSTEM_DOMAIN_ID)
            ? studio.bootstrap : { enabled: false, origin: null },
          domains: availableDomains.map(domain => toPublicDomain(domain, blueprintIds)),
          defaultLandingPath: landingPath(availableDomains, roles, prefs),
          roleLandingPath: landingPath(availableDomains, roles, { ...prefs, defaultHome: null }),
          preferences: prefs, pending,
        };
      }),
      pending: action('GET', async (_ctx, id, roles, domains) => pendingFor(id, roles, domains, true)),
      search: action('GET', async (ctx, id, roles, domains) => {
        if (isDesignOnlyViewer(roles)) return [];
        const input = z.string().trim().max(100).safeParse(ctx.query?.q ?? '');
        if (!input.success) ctx.throw(400, 'Invalid search query');
        if (!input.data) return [];
        const actor = { userId: id, roles };
        // Start adapters first so their short, independent budgets receive pool slots
        // before any table scans begin. Both helpers isolate per-source failures.
        const adaptersPromise = adapterResults(domains, input.data, { actor });
        const tablesPromise = searchTables(this.db, domains, roles, input.data);
        const [adapterOutcome, tableOutcome] = await Promise.allSettled([adaptersPromise, tablesPromise]);
        const adapters = adapterOutcome.status === 'fulfilled' ? adapterOutcome.value : [];
        const tables = tableOutcome.status === 'fulfilled' ? tableOutcome.value : [];
        return [...tables, ...adapters].slice(0, 32);
      }),
      preferences: action('POST', async (ctx, id, roles, domains) => {
        if (isDesignOnlyViewer(roles)) return ctx.throw(403, 'Read-only role');
        const input = PREF_UPDATE.safeParse(ctx.action?.params?.values);
        if (!input.success) return ctx.throw(400, 'Invalid shell preferences');
        const { favorites, defaultHome, theme } = input.data;
        const scoped = resolvePreferences(input.data, domains);
        if ((favorites && favorites.some((path) => !scoped.favorites.includes(canonicalLocation(path, domains)))) ||
          (defaultHome && !scoped.defaultHome)) ctx.throw(403, 'Workbench is unavailable');
        // Update only the supplied fields so concurrent requests for different settings preserve each other.
        await preferences.upsert({
          user_id: id,
          ...(favorites !== undefined ? { favorites: scoped.favorites } : {}),
          ...(defaultHome !== undefined ? { defaultHome: scoped.defaultHome } : {}),
          ...(theme !== undefined ? { theme } : {}),
        });
        return resolvePreferences(await preferences.findByPk(id, { raw: true }), domains);
      }),
      runtimeConfig: (async (ctx: Context, next: () => Promise<unknown>) => {
        if (ctx.request.method !== 'GET') ctx.throw(405, 'Method not allowed');
        const { oidc: _serverOnly, ...config } = loadRuntimeConfig();
        ctx.set('Cache-Control', 'public, max-age=60');
        ctx.set('ETag', `"${config.versionFingerprint}"`);
        ctx.withoutDataWrapping = true;
        ctx.body = { data: config };
        return next();
      }) as Handler,
    };
    const signOut = studioSignOut(this.app, studio.revokeUserSessions);
    this.app.use?.((ctx, next) => {
      const path = ctx.path ?? ctx.request.path;
      return path?.endsWith('/auth:signOut') ? signOut(ctx, next) : next();
    }, { tag: 'workbench-shell-sign-out', before: ['auth', 'resourceManager', 'resourcer'] });
    this.app.resourceManager.use(async (ctx, next) => {
      if (ctx.action?.resourceName === 'auth' && ctx.action.actionName === 'signOut') return signOut(ctx, next);
      if (ctx.action?.resourceName?.split('.').some(name => platformTables.includes(name))) {
        ctx.throw(403, 'Use scoped platform configuration actions');
      }
      if (ctx.action?.resourceName?.split('.').includes(GUARD_EVENTS)) ctx.throw(403, 'Private security events');
      if (ctx.action?.resourceName?.split('.').some(name => notificationTables.includes(name))) {
        ctx.throw(403, 'Use scoped notification actions');
      }
      if (ctx.action?.resourceName?.split('.').includes(FEEDBACK_COLLECTION)) ctx.throw(403, 'Use scoped feedback actions');
      if (ctx.action?.resourceName?.split('.').includes(ATTACHMENTS)) ctx.throw(403, 'Use scoped attachment actions');
      if (ctx.action?.resourceName?.split('.').some(name => name === GOVERNANCE || name === EXCEPTIONS)) {
        ctx.throw(403, 'Private governance collection');
      }
      if (ctx.action?.resourceName?.split('.').includes(PREFS)) ctx.throw(403, 'Use the scoped shell preferences action');
      if (ctx.action?.resourceName?.split('.').some(name => privateMcpCollections.has(name))) {
        ctx.throw(403, 'Use the scoped MCP actions');
      }
      if (ctx.action?.resourceName === RESOURCE && !['runtimeConfig', 'mcp', ...internalStudioActions].includes(ctx.action.actionName ?? '')) {
        authenticatedUserId(ctx);
        await recoverStaleRoleHeader(ctx, readGrants);
      }
      return next();
    }, { tag: 'workbench-shell-access', before: 'setCurrentRole', after: 'auth' });
    const loggedInActions = Object.keys(actions).filter((name) => name !== 'runtimeConfig');
    const allActions: Record<string, Handler> = { ...actions, ...registerMcp(this.app, db), ...registerAdminCenter(this.app, db),
      ...registerAttachments(this.app, db), ...registerNotifications(this.app, db), ...registerSecurityGuard(this.app, db),
      ...registerBlueprints(this.app, db, (roles, ids) => visibleBlueprintIds(registry.getSnapshot(), roles, ids)),
      ...registerFeedback(this.app, db), ...registerPlatformConfigs(this.app, db), ...studio.actions };
    // Restrict the dedicated key even on actions that don't require a session identity.
    for (const [name, handler] of Object.entries(allActions)) {
      if (name === 'notificationsDispatchDue') continue;
      allActions[name] = async (ctx, next) => {
        const { activeRole, isApiKey } = activeRoleScope(ctx.state);
        if (isApiKey && activeRole === dispatcherRole) return ctx.throw(403, 'Dispatch key is restricted');
        return handler(ctx, next);
      };
    }
    this.app.resourceManager.define({ name: RESOURCE, actions: allActions, only: Object.keys(allActions) });
    this.app.acl.allow(RESOURCE, ['runtimeConfig'], 'public');
    this.app.acl.allow(RESOURCE, loggedInActions, 'loggedIn');
  }
}

export default WorkbenchShellPlugin;
