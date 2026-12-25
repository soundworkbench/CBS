import type {
  ShellAdapterActor,
  ShellBootstrap,
  ShellPendingItem,
  ShellPendingSummary,
  ShellSearchContext,
  ShellSearchResult,
  ShellTelemetrySearchContext,
  ShellTheme,
  WorkbenchDomain,
  WorkbenchRegistration,
} from './registration';

export const WORKBENCH_GROUPS = ['strategy', 'core-process', 'enabling'] as const;
export const workbenchIdPattern = /^[a-z][a-z0-9-]{0,47}$/;

const rolePattern = /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,79}$/;
const routePattern = /^\/(?:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)?$/;
const pathSegmentPattern = /^\/(?:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\/?)?$/;
const emailAddress = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/u;
const formattedPhone = /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)|\b\d{2,4})[\s.-]\d{2,4}[\s.-]\d{3,4}\b|\+\d{8,15}\b/;
const contactField = /^(?:email(?:_?address)?|phone(?:_?number)?|mobile(?:_?number)?|employee_?(?:id|number)|user_?id)$/i;

export interface LiteValidator<T> {
  parse(value: unknown): T;
  safeParse(value: unknown): { success: true; data: T } | { success: false; error: Error };
  parseAsync(value: unknown): Promise<T>;
}

function fail(message: string): never {
  const err = new Error(message);
  err.name = 'ZodError';
  throw err;
}

function makeValidator<T>(fn: (value: unknown) => T): LiteValidator<T> {
  return {
    parse: fn,
    safeParse(value: unknown) {
      try {
        return { success: true, data: fn(value) };
      } catch (error) {
        return { success: false, error: error instanceof Error ? error : new Error(String(error)) };
      }
    },
    async parseAsync(value: unknown) {
      return fn(value);
    },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertStrictObject(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!isPlainObject(value)) fail('Expected object');
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail('Unrecognized key: ' + key);
  }
  return value;
}

function parseRegexString(value: unknown, pattern: RegExp, msg = 'Invalid string'): string {
  if (typeof value !== 'string' || !pattern.test(value)) fail(msg);
  return value;
}

function parseTrimmedString(value: unknown, min: number, max: number): string {
  if (typeof value !== 'string') fail('Expected string');
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) fail('Invalid string length');
  return trimmed;
}

function parseStringLen(value: unknown, min: number, max: number): string {
  if (typeof value !== 'string' || value.length < min || value.length > max) fail('Invalid string');
  return value;
}

function parseIntRange(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) fail('Invalid integer');
  return value;
}

function parseEnum<T extends string>(value: unknown, values: readonly T[]): T {
  if (typeof value !== 'string' || !values.includes(value as T)) fail('Invalid enum value');
  return value as T;
}

function parseArray<T>(value: unknown, item: (v: unknown) => T, max?: number): T[] {
  if (!Array.isArray(value)) fail('Expected array');
  if (max !== undefined && value.length > max) fail('Array too long');
  return value.map(item);
}

function parseRoute(value: unknown): string {
  if (typeof value !== 'string' || !routePattern.test(value) || /[\r\n]/.test(value)) fail('Use a local route');
  return value;
}

export function isShellPath(value: unknown): value is string {
  return typeof value === 'string' &&
    value.length <= 512 &&
    !/[\\\u0000-\u0020\u007f]/.test(value) &&
    pathSegmentPattern.test(value.split(/[?#]/, 1)[0] ?? '');
}

function parseShellPath(value: unknown): string {
  if (!isShellPath(value)) fail('Use a local workbench path');
  return value;
}

export const shellPath = makeValidator(parseShellPath);

export function pathWithin(path: string, base: string): boolean {
  const pathname = path.split(/[?#]/, 1)[0]?.replace(/\/$/, '') || '/';
  return pathname === base || pathname.startsWith(base + '/');
}

export function hasContactData(value: string): boolean {
  return emailAddress.test(value) || formattedPhone.test(value);
}

function publicResultPath(path: string): boolean {
  const url = new URL(path, 'https://example.invalid');
  try {
    return !hasContactData(decodeURIComponent(url.hash)) && [...url.searchParams].every(([key, value]) =>
      !contactField.test(key) && !hasContactData(value));
  } catch {
    return false;
  }
}

function parseSearchResult(value: unknown): ShellSearchResult {
  const obj = assertStrictObject(value, ['id', 'label', 'path', 'detail']);
  const id = parseStringLen(obj.id, 1, 300);
  const label = parseTrimmedString(obj.label, 1, 100);
  const path = parseShellPath(obj.path);
  if (!publicResultPath(path)) fail('Invalid result path');
  const detail = obj.detail === undefined ? undefined : parseStringLen(obj.detail, 0, 300);
  if ([id, label, detail ?? ''].some(hasContactData)) fail('Use business identifiers and labels');
  return detail === undefined ? { id, label, path } : { id, label, path, detail };
}

export const shellSearchResultSchema = makeValidator(parseSearchResult);

function parsePendingItem(value: unknown): ShellPendingItem {
  const obj = assertStrictObject(value, ['id', 'label', 'path', 'count', 'dedupeKey', 'round', 'actionableByUserId']);
  const out: ShellPendingItem = {
    id: parseStringLen(obj.id, 1, 100),
    label: parseTrimmedString(obj.label, 1, 100),
    path: parseShellPath(obj.path),
    count: parseIntRange(obj.count, 1, Number.MAX_SAFE_INTEGER),
  };
  if (obj.dedupeKey !== undefined) out.dedupeKey = parseStringLen(obj.dedupeKey, 1, 160);
  if (obj.round !== undefined) out.round = parseIntRange(obj.round, 1, 999);
  if (obj.actionableByUserId !== undefined) out.actionableByUserId = parseStringLen(obj.actionableByUserId, 1, 64);
  return out;
}

function parsePendingSummary(value: unknown, maxItems?: number): ShellPendingSummary {
  const obj = assertStrictObject(value, ['count', 'items']);
  return {
    count: parseIntRange(obj.count, 0, Number.MAX_SAFE_INTEGER),
    items: parseArray(obj.items, parsePendingItem, maxItems),
  };
}

export const shellPendingSummarySchema = makeValidator(value => parsePendingSummary(value, 30));
export const pendingAggregateSchema = makeValidator(value => parsePendingSummary(value));

function parseAdapterActor(value: unknown): ShellAdapterActor {
  const obj = assertStrictObject(value, ['userId', 'roles']);
  const out: { userId?: string; roles?: readonly string[] } = {};
  if (obj.userId !== undefined) out.userId = parseStringLen(obj.userId, 1, 64);
  if (obj.roles !== undefined) out.roles = parseArray(obj.roles, v => parseRegexString(v, rolePattern), 50);
  return out;
}

function isAbortSignal(value: unknown): value is AbortSignal {
  if (!value || typeof value !== 'object') return false;
  if (typeof AbortSignal !== 'undefined' && value instanceof AbortSignal) return true;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.aborted === 'boolean' &&
    typeof candidate.addEventListener === 'function' &&
    typeof candidate.removeEventListener === 'function';
}

function isTelemetrySearchContext(value: unknown): value is ShellTelemetrySearchContext {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  if (!isAbortSignal(record.signal) ||
    !Number.isSafeInteger(record.deadlineAtMs) ||
    !Number.isSafeInteger(record.limit) ||
    (record.limit as number) < 0 ||
    typeof record.reportCategory !== 'function' ||
    (record.reportCategoryStart !== undefined && typeof record.reportCategoryStart !== 'function') ||
    (record.userId !== undefined && (typeof record.userId !== 'string' || record.userId.length < 1 || record.userId.length > 64))) {
    return false;
  }
  if (record.roles !== undefined) {
    if (!Array.isArray(record.roles) || record.roles.length > 50) return false;
    for (const r of record.roles) {
      if (typeof r !== 'string' || !rolePattern.test(r)) return false;
    }
  }
  return true;
}

function parseSearchContext(value: unknown): ShellSearchContext {
  try {
    return parseAdapterActor(value);
  } catch {
    if (isTelemetrySearchContext(value)) return value;
    fail('Invalid search context');
  }
}

const LINK_KEYS = ['key', 'label', 'path', 'alert', 'badge', 'requiredRoles'] as const;
const MENU_KEYS = [...LINK_KEYS, 'icon', 'group', 'defaultCollapsed', 'children'] as const;
const SETTING_KEYS = ['key', 'label', 'path', 'scope', 'section', 'icon', 'meta', 'consolidatesSystemKeys', 'requiredRoles'] as const;
const DOMAIN_KEYS = ['id', 'systemBlueprint', 'layoutMode', 'displayTitle', 'shortName', 'group', 'basePath', 'legacyPaths', 'menus', 'settings', 'requiredRoles'] as const;
const REGISTRATION_KEYS = [...DOMAIN_KEYS, 'resolveMenus', 'prefetch', 'searchAdapter', 'pendingCountAdapter'] as const;

function parseLink(value: unknown, allowedKeys: readonly string[] = LINK_KEYS) {
  const obj = assertStrictObject(value, allowedKeys);
  const out: WorkbenchDomain['menus'][number] = {
    key: parseRegexString(obj.key, workbenchIdPattern),
    label: parseTrimmedString(obj.label, 1, 100),
    path: parseShellPath(obj.path),
  };
  if (obj.alert !== undefined) out.alert = parseEnum(obj.alert, ['red', 'orange'] as const);
  if (obj.badge !== undefined) out.badge = parseIntRange(obj.badge, 0, Number.MAX_SAFE_INTEGER);
  if (obj.requiredRoles !== undefined) {
    out.requiredRoles = parseArray(obj.requiredRoles, v => parseRegexString(v, rolePattern), 50);
  }
  return { obj, out };
}

function parseMenu(value: unknown): WorkbenchDomain['menus'][number] {
  const { obj, out } = parseLink(value, MENU_KEYS);
  if (obj.icon !== undefined) out.icon = parseRegexString(obj.icon, workbenchIdPattern);
  if (obj.group !== undefined) out.group = parseTrimmedString(obj.group, 1, 100);
  if (obj.defaultCollapsed !== undefined) {
    if (typeof obj.defaultCollapsed !== 'boolean') fail('Expected boolean');
    out.defaultCollapsed = obj.defaultCollapsed;
  }
  if (obj.children !== undefined) out.children = parseArray(obj.children, v => parseLink(v).out, 30);
  return out;
}

function parseSetting(value: unknown): NonNullable<WorkbenchDomain['settings']>[number] {
  const obj = assertStrictObject(value, SETTING_KEYS);
  const out: NonNullable<WorkbenchDomain['settings']>[number] = {
    key: parseRegexString(obj.key, workbenchIdPattern),
    label: parseTrimmedString(obj.label, 1, 100),
    path: parseShellPath(obj.path),
  };
  if (obj.scope !== undefined) out.scope = parseEnum(obj.scope, ['system', 'workbench'] as const);
  if (obj.section !== undefined) out.section = parseEnum(obj.section, ['tools', 'admin'] as const);
  if (obj.icon !== undefined) out.icon = parseRegexString(obj.icon, workbenchIdPattern);
  if (obj.meta !== undefined) out.meta = parseTrimmedString(obj.meta, 1, 32);
  if (obj.consolidatesSystemKeys !== undefined) {
    out.consolidatesSystemKeys = parseArray(obj.consolidatesSystemKeys, v => parseRegexString(v, workbenchIdPattern), 20);
  }
  if (obj.requiredRoles !== undefined) {
    out.requiredRoles = parseArray(obj.requiredRoles, v => parseRegexString(v, rolePattern), 50);
  }
  return out;
}

export function menuLinks(menus: WorkbenchDomain['menus']) {
  return menus.flatMap(item => [item, ...item.children ?? []]);
}

function validRoutes(domain: WorkbenchDomain) {
  if (domain.systemBlueprint?.route && !pathWithin(domain.systemBlueprint.route, domain.basePath) && !pathWithin(domain.systemBlueprint.route, '/blueprint')) return false;
  const entries = [...menuLinks(domain.menus), ...domain.settings ?? []];
  return new Set([domain.basePath, ...(domain.legacyPaths ?? [])]).size === 1 + (domain.legacyPaths?.length ?? 0) &&
    new Set(entries.map(({ key }) => key)).size === entries.length &&
    new Set(entries.map(({ path }) => path)).size === entries.length &&
    entries.every(({ path }) => pathWithin(path, domain.basePath));
}

const dispatch = Symbol.for('soundworkbench.adapter.dispatch');

function createAdapter<A extends unknown[], R>(parseArgs: (values: unknown[]) => A, parseReturn: (value: unknown) => R) {
  type Callback = (...args: A) => Promise<R>;
  type Checked = Callback & { [dispatch]?: (owner: object, current: () => boolean, ...args: A) => Promise<R> };
  function wrap(fn: Callback, guard?: () => void): Callback {
    return async (...values: A) => {
      const parsedArgs = await Promise.resolve().then(() => parseArgs(values));
      guard?.();
      const result = await fn(...parsedArgs);
      return parseReturn(result);
    };
  }
  function invoke(owner: object, callback: Checked, current: () => boolean, ...args: A) {
    const guarded = wrap(
      (...values: A) => {
        const forward = callback[dispatch];
        return forward ? forward(owner, current, ...values) : callback.apply(owner, values);
      },
      () => { if (!current()) throw new Error('Expired workbench adapter'); },
    );
    return guarded(...args);
  }
  function parseField(value: unknown): Callback {
    if (typeof value !== 'function') fail('Expected function');
    const fn = value as Callback;
    const validated = wrap(fn);
    Object.defineProperty(validated, dispatch, {
      value: (owner: object, current: () => boolean, ...args: A) => invoke(owner, fn, current, ...args),
    });
    return validated;
  }
  return { parseField, invoke };
}

type SearchArgs = [query: string, signal?: AbortSignal, context?: ShellSearchContext];
type PendingArgs = [actor?: ShellAdapterActor];

function parseSearchArgs(values: unknown[]): SearchArgs {
  if (!Array.isArray(values) || values.length < 1 || values.length > 3) fail('Invalid search args');
  const query = values[0];
  if (typeof query !== 'string') fail('Expected string query');
  const signal = values[1];
  if (signal !== undefined && !isAbortSignal(signal)) fail('Expected AbortSignal');
  const context = values[2] === undefined ? undefined : parseSearchContext(values[2]);
  if (context !== undefined) return [query, signal, context];
  if (signal !== undefined) return [query, signal];
  return [query];
}

function parsePendingArgs(values: unknown[]): PendingArgs {
  if (!Array.isArray(values) || values.length > 1) fail('Invalid pending args');
  const actor = values[0] === undefined ? undefined : parseAdapterActor(values[0]);
  return actor === undefined ? [] : [actor];
}

const prefetchAdapter = createAdapter<[string], void>(
  values => {
    if (!Array.isArray(values) || values.length !== 1) fail('Invalid prefetch args');
    return [parseShellPath(values[0])];
  },
  value => {
    if (value !== undefined) fail('Expected void');
  },
);
const searchAdapter = createAdapter<SearchArgs, ShellSearchResult[]>(
  parseSearchArgs,
  value => parseArray(value, parseSearchResult, 30),
);
const pendingAdapter = createAdapter<PendingArgs, ShellPendingSummary>(
  parsePendingArgs,
  value => parsePendingSummary(value, 30),
);

export const invokePrefetch = prefetchAdapter.invoke;
export const invokeSearch = searchAdapter.invoke;
export const invokePending = pendingAdapter.invoke;

function parseNonRootRoute(value: unknown): string {
  const r = parseRoute(value);
  if (r === '/') fail('Route cannot be /');
  return r;
}

function parseBaseDomain(value: unknown, allowRegistration: boolean): WorkbenchDomain | WorkbenchRegistration {
  const obj = assertStrictObject(value, allowRegistration ? REGISTRATION_KEYS : DOMAIN_KEYS);
  const shortName = parseTrimmedString(obj.shortName, 2, 24);
  if (/(?:工作台|\bworkbench)$/i.test(shortName) ||
    !(/^[\p{Script=Han}]{2,4}$/u.test(shortName) || !/\p{Script=Han}/u.test(shortName))) {
    fail('Use a short label');
  }
  const out: WorkbenchRegistration = {
    id: parseRegexString(obj.id, workbenchIdPattern),
    shortName,
    group: parseEnum(obj.group, [...WORKBENCH_GROUPS, 'personal'] as const),
    basePath: parseNonRootRoute(obj.basePath),
    menus: parseArray(obj.menus, parseMenu, 7),
  };
  if (obj.systemBlueprint !== undefined) {
    const bp = assertStrictObject(obj.systemBlueprint, allowRegistration ? ['route', 'label', 'loadSpec'] : ['route', 'label']);
    const bpOut: NonNullable<WorkbenchRegistration['systemBlueprint']> = {};
    if (bp.route !== undefined) bpOut.route = parseRoute(bp.route);
    if (bp.label !== undefined) bpOut.label = parseTrimmedString(bp.label, 1, 100);
    if (allowRegistration && bp.loadSpec !== undefined) {
      if (typeof bp.loadSpec !== 'function') fail('Expected function');
      bpOut.loadSpec = bp.loadSpec as NonNullable<WorkbenchRegistration['systemBlueprint']>['loadSpec'];
    }
    out.systemBlueprint = bpOut;
  }
  if (obj.layoutMode !== undefined) out.layoutMode = parseEnum(obj.layoutMode, ['topbar', 'inset'] as const);
  if (obj.displayTitle !== undefined) {
    const title = parseTrimmedString(obj.displayTitle, 1, 24);
    if (/[\r\n\u2028\u2029]/.test(title)) fail('Use a single-line title');
    out.displayTitle = title;
  }
  if (obj.legacyPaths !== undefined) out.legacyPaths = parseArray(obj.legacyPaths, parseNonRootRoute, 12);
  if (obj.settings !== undefined) out.settings = parseArray(obj.settings, parseSetting, 20);
  if (obj.requiredRoles !== undefined) out.requiredRoles = parseArray(obj.requiredRoles, v => parseRegexString(v, rolePattern), 50);
  if (allowRegistration) {
    if (obj.resolveMenus !== undefined) {
      if (typeof obj.resolveMenus !== 'function') fail('Expected function');
      out.resolveMenus = obj.resolveMenus as WorkbenchRegistration['resolveMenus'];
    }
    if (obj.prefetch !== undefined) out.prefetch = prefetchAdapter.parseField(obj.prefetch);
    if (obj.searchAdapter !== undefined) out.searchAdapter = searchAdapter.parseField(obj.searchAdapter);
    if (obj.pendingCountAdapter !== undefined) out.pendingCountAdapter = pendingAdapter.parseField(obj.pendingCountAdapter);
  }
  if (!validRoutes(out)) fail('Menus and aliases must use unique routes in their workbench');
  return out;
}

export const workbenchDomainSchema = makeValidator<WorkbenchDomain>(value => parseBaseDomain(value, false));
export const workbenchRegistrationSchema = makeValidator<WorkbenchRegistration>(value => parseBaseDomain(value, true) as WorkbenchRegistration);

/** Safe to pass to navigation or bootstrap without invoking or exposing a local loader. */
export function resolveDomainBlueprintMeta({ id, systemBlueprint }: WorkbenchDomain) {
  if (!systemBlueprint) return undefined;
  return { route: systemBlueprint.route ?? '/blueprint/' + encodeURIComponent(id), label: systemBlueprint.label ?? '系统蓝图' };
}

export function studioOrigin(value: unknown, allowLoopbackHttp: boolean): string | null {
  if (typeof value !== 'string' || !/^https?:\/\/[^\s/?#@\\%]+\/*$/i.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' ||
      (allowLoopbackHttp && /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/*$/i.test(value))) return url.origin;
  } catch {
    // Invalid hosts and ports disable the optional integration.
  }
  return null;
}

export function parseBootstrapPayload(value: unknown): ShellBootstrap {
  if (!isPlainObject(value)) fail('Expected object');
  const viewerKey = parseTrimmedString(value.viewerKey, 1, Infinity);
  const roles = value.roles === undefined ? undefined : parseArray(value.roles, v => parseTrimmedString(v, 1, Infinity));
  const domains = parseArray(value.domains, v => parseBaseDomain(v, false));
  const defaultLandingPath = parseShellPath(value.defaultLandingPath);
  const roleLandingPath = value.roleLandingPath === undefined ? undefined : parseShellPath(value.roleLandingPath);
  if (!isPlainObject(value.preferences)) fail('Expected preferences object');
  const preferences = {
    favorites: parseArray(value.preferences.favorites, parseShellPath, 32),
    defaultHome: value.preferences.defaultHome === null ? null : parseShellPath(value.preferences.defaultHome),
    theme: parseEnum<ShellTheme>(value.preferences.theme, ['system', 'light', 'dark'] as const),
  };
  const pending = parsePendingSummary(value.pending);
  const validLanding = domains.length
    ? domains.some(domain => domain.basePath === defaultLandingPath)
    : defaultLandingPath === '/';
  if (!validLanding) fail('Invalid defaultLandingPath');
  const out: ShellBootstrap = { viewerKey, domains, defaultLandingPath, preferences, pending };
  if (value.designStudio !== undefined) {
    const studio = value.designStudio;
    const origin = isPlainObject(studio) && studio.enabled === true ? studioOrigin(studio.origin, true) : null;
    out.designStudio = { enabled: origin !== null, origin };
  }
  if (roles !== undefined) out.roles = roles;
  if (roleLandingPath !== undefined) out.roleLandingPath = roleLandingPath;
  return out;
}
